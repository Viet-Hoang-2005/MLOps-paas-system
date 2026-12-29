"""Build requests.

Copying a model's inputs into the build's own prefix is slow object-storage I/O. It never
runs while a row or project lock is held: the request is validated under the lock and a plain
snapshot is taken, the inputs are copied with no lock, and the build is created in a second
short transaction that validates again. The Build row does not exist before its inputs do,
so a crash between the steps leaves only unreferenced objects, never a half-built Build.
"""

import json
import uuid
from dataclasses import dataclass, field
from pathlib import Path

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.catalog.models import ModelPreview
from apps.deployment.builds.tasks import cancel_build, execute_build
from apps.deployment.models import Build, BuildInputAsset
from common.api.exceptions import Conflict
from common.validation.revisions import validate_output_revision
from infrastructure.storage import S3Storage
from infrastructure.storage.paths import build_input_prefix, build_prefix

ACTIVE_BUILD_STATUSES = ("pending", "queued", "building")
PREVIEW_SUMMARY_FIELDS = {
    "metrics": "metrics_summary",
    "params": "params_summary",
    "model_insights": "insights_summary",
    "feature_importance": "insights_summary",
}


@dataclass
class _Source:
    """One object to copy into the build's input prefix, captured while the lock was held."""

    kind: str
    name: str
    uri: str
    checksum: str = ""
    size_bytes: int | None = None
    content_type: str = ""
    metadata: dict = field(default_factory=dict)


@dataclass
class _Staged:
    source: _Source
    copied: object


def _enqueue(build):
    result = execute_build.delay(str(build.public_id))
    Build.objects.filter(pk=build.pk).update(celery_task_id=result.id)


def _discard(storage, tenant_id, project_public_id, build_public_id):
    storage.delete_prefix(build_prefix(tenant_id, project_public_id, build_public_id))


def _discard_unused(storage, tenant_id, project_public_id, build_public_id):
    """Remove the copied inputs of a build that was never created.

    A failure can also surface after the commit (an on_commit callback that cannot reach the
    broker); the inputs then belong to a real Build and must stay.
    """
    if not Build.objects.filter(public_id=build_public_id).exists():
        _discard(storage, tenant_id, project_public_id, build_public_id)


def _asset_from_copy(build, staged):
    source, copied = staged.source, staged.copied
    return BuildInputAsset(
        build=build,
        kind=source.kind,
        name=source.name,
        s3_uri=copied.uri,
        checksum=copied.checksum or source.checksum,
        size_bytes=copied.size_bytes if copied.size_bytes is not None else (source.size_bytes or 0),
        content_type=copied.content_type or source.content_type,
        metadata=source.metadata,
    )


def _stage_source(storage, tenant_id, project_public_id, build_public_id, source):
    prefix = build_input_prefix(tenant_id, project_public_id, build_public_id, source.kind)
    return _Staged(source, storage.copy(source.uri, f"{prefix}{source.name}"))


def inherit_input_rules(source, artifact, storage):
    from apps.ctconfig.bindings import read_artifact

    champion = read_artifact(artifact, storage)
    if not isinstance(champion, dict) or "x-mlops-rules" not in champion:
        return
    candidate = json.loads(storage.read(source.uri))
    if candidate != champion:
        champion.pop("x-mlops-rules")
        if candidate != champion:
            raise ValueError("Candidate input schema differs from the Champion.")
    # Stage the verified bytes so publication pins the same checksum across generations.
    source.uri = artifact.uri
    source.checksum = artifact.checksum
    source.size_bytes = artifact.size_bytes


def request_training_build(
    *, job, backend, output_revision=None, storage=None, maintenance_run_id=None, display_name=""
):
    """Create or reuse the image build backed by immutable training outputs."""

    storage = storage or S3Storage()
    if not job.project_id:
        raise Conflict("Assign this training job to a project before building a model.")
    expected_revision = validate_output_revision(output_revision, required=False)

    # 1. Validate and snapshot under the lock.
    with transaction.atomic():
        project = type(job.project).objects.select_for_update().get(pk=job.project_id)
        if project.deletion_state != "active":
            raise Conflict("This project is being deleted.")
        job = (
            type(job).objects.select_for_update(of=("self",)).select_related("project", "project__owner").get(pk=job.pk)
        )
        _check_training_job(job, expected_revision, maintenance_run_id)
        existing = _existing_training_build(job)
        if existing:
            return existing, False
        from apps.training.outputs.index import public_outputs

        output = public_outputs(job).filter(kind="model", public_id=job.artifact_selection.get("model_id")).first()
        if not output or not output.s3_uri:
            raise ValidationError({"job": "This training job has no model output."})
        sources = [
            _Source(
                kind="training_output",
                name=Path(output.relative_path).name,
                uri=output.s3_uri,
                checksum=output.checksum,
                size_bytes=output.size_bytes,
                content_type=output.content_type,
                metadata={"source_job_id": str(job.public_id)},
            )
        ]
        for slot, identifier in job.artifact_selection.get("artifacts", {}).items():
            asset = job.outputs.get(public_id=identifier)
            sources.append(
                _Source(
                    kind=slot,
                    name=Path(asset.relative_path).name if slot == "transformer" else slot + ".json",
                    uri=asset.s3_uri,
                    checksum=asset.checksum,
                    size_bytes=asset.size_bytes,
                    content_type=asset.content_type,
                )
            )
        for supp in job.outputs.filter(kind__in=("source_code", "reference_data")):
            if supp.s3_uri:
                sources.append(
                    _Source(
                        kind=supp.kind,
                        name=Path(supp.relative_path).name,
                        uri=supp.s3_uri,
                        checksum=supp.checksum,
                        size_bytes=supp.size_bytes,
                        content_type=supp.content_type,
                        metadata={"entry_point": Path(supp.relative_path).name}
                        if supp.kind == "source_code"
                        else supp.metadata,
                    )
                )
        summary_sources = [
            (asset.kind, asset.name, asset.uri) for asset in sources if asset.kind in PREVIEW_SUMMARY_FIELDS
        ]
        revision = job.output_revision
        tenant_id, project_public_id = job.project.owner.tenant_id, job.project.public_id
        flavor, requirements = (
            job.model_flavor,
            job.build_requirements_text if job.build_requirements_text is not None else job.requirements_text,
        )
    build_public_id = uuid.uuid4()

    # 2. Copy with no lock held.
    try:
        schema = next((item for item in sources if item.kind == "input_schema"), None)
        if schema:
            from apps.registry.models import ModelArtifact

            artifact = ModelArtifact.objects.filter(
                kind="input_schema", version__project_id=job.project_id,
                version__expected_maintenance_runs__training_job=job,
                version__expected_maintenance_runs__project_id=job.project_id,
            ).first()
            if artifact:
                inherit_input_rules(schema, artifact, storage)
        staged = [
            _stage_source(storage, tenant_id, project_public_id, build_public_id, source)
            for source in sources
        ]
        summaries = _training_summaries(storage, summary_sources)

        # 3. Create the Build in a short transaction, validating again.
        with transaction.atomic():
            project = type(job.project).objects.select_for_update().get(pk=job.project_id)
            if project.deletion_state != "active":
                raise Conflict("This project is being deleted.")
            job = (
                type(job)
                .objects.select_for_update(of=("self",))
                .select_related("project", "project__owner")
                .get(pk=job.pk)
            )
            _check_training_job(job, expected_revision, maintenance_run_id)
            if job.output_revision != revision:
                raise Conflict("Training output changed while the build was being prepared. Try again.")
            existing = _existing_training_build(job)
            if existing:
                # A concurrent request won; its build is the one to use.
                _discard(storage, tenant_id, project_public_id, build_public_id)
                return existing, False
            build = Build.objects.create(
                public_id=build_public_id,
                display_name=display_name,
                project=job.project,
                source_job=job,
                source_job_reference=job.public_id,
                flavor=flavor,
                artifact_format="raw",
                requirements_snapshot=requirements,
                source_output_revision=revision,
                backend=backend,
                status="queued",
                **summaries,
            )
            BuildInputAsset.objects.bulk_create(_asset_from_copy(build, item) for item in staged)
            transaction.on_commit(lambda: _enqueue(build))
            return build, True
    except Exception:
        _discard_unused(storage, tenant_id, project_public_id, build_public_id)
        raise


def _check_training_job(job, expected_revision, maintenance_run_id):
    from apps.ct.models import MaintenanceRun

    run = MaintenanceRun.objects.filter(
        training_job=job, decision__policy__config__execution_mode="candidate_only",
    ).first()
    if run and (run.pk != maintenance_run_id or run.state != "running"):
        raise Conflict("A Replay Candidate build must be requested by its active maintenance run.")
    if job.deletion_requested_at:
        raise Conflict("This training job is being deleted.")
    if job.status != "completed":
        raise ValidationError({"job": "Training must complete successfully before it can be registered."})
    if job.outputs_purged_at is not None:
        raise ValidationError({"job": "Training outputs have been deleted."})
    if expected_revision is not None and expected_revision != job.output_revision:
        raise Conflict("Training output changed in another session. Reload before building.")


def _existing_training_build(job):
    existing = job.builds.filter(status__in=ACTIVE_BUILD_STATUSES).first()
    if not existing:
        return None
    if existing.deletion_state != "active":
        raise Conflict("Wait for the previous training build cleanup to finish.")
    if existing.source_output_revision == job.output_revision:
        return existing
    raise Conflict("A build for this training job with a different revision is already running.")


def _training_summaries(storage, summary_sources):
    from apps.training.outputs.selection import importance_summary, validate_json

    result = {"metrics_summary": {}, "params_summary": {}, "insights_summary": {}}
    for kind, _, uri in summary_sources:
        value = validate_json(storage.read(uri, max_bytes=1024**2 + 1), kind)
        if kind == "metrics":
            result["metrics_summary"] = value
        elif kind == "params":
            result["params_summary"] = value
        else:
            result["insights_summary"][kind] = importance_summary(value) if kind == "feature_importance" else value
    return result


def request_preview_build(*, project, revision, backend, storage=None, display_name=""):
    storage = storage or S3Storage()

    # 1. Validate and snapshot under the lock.
    with transaction.atomic():
        project = type(project).objects.select_for_update().get(pk=project.pk)
        preview = _check_preview(project, revision)
        sources = [
            _Source(
                kind=asset.kind,
                name=asset.name,
                uri=asset.s3_uri,
                checksum=asset.checksum,
                size_bytes=asset.size_bytes,
                content_type=asset.content_type,
            )
            for asset in preview.assets.all()
        ]
        flavor, artifact_format, requirements = preview.flavor, preview.artifact_format, preview.requirements_text
        tenant_id, project_public_id = project.owner.tenant_id, project.public_id
    build_public_id = uuid.uuid4()

    # 2. Copy and read with no lock held.
    try:
        staged = [
            _stage_source(storage, tenant_id, project_public_id, build_public_id, source)
            for source in sources
        ]
        summaries = _preview_summaries(storage, staged)

        # 3. Create the Build in a short transaction, validating again.
        with transaction.atomic():
            project = type(project).objects.select_for_update().get(pk=project.pk)
            _check_preview(project, revision)
            build = Build.objects.create(
                public_id=build_public_id,
                display_name=display_name,
                project=project,
                preview_revision=revision,
                flavor=flavor,
                artifact_format=artifact_format,
                requirements_snapshot=requirements,
                backend=backend,
                status="queued",
                **summaries,
            )
            BuildInputAsset.objects.bulk_create(_asset_from_copy(build, item) for item in staged)
            transaction.on_commit(lambda: _enqueue(build))
        return build
    except Exception:
        _discard_unused(storage, tenant_id, project_public_id, build_public_id)
        raise


def _check_preview(project, revision):
    if project.deletion_state != "active":
        raise Conflict("This project is being deleted.")
    preview = ModelPreview.objects.select_for_update().get(project=project)
    if preview.revision != revision:
        raise Conflict("Preview changed. Reload before building.")
    if not preview.flavor or not preview.assets.filter(kind="source_artifact").exists():
        raise ValidationError({"preview": "Upload a valid model artifact before building."})
    return preview


def _preview_summaries(storage, staged):
    summaries = {"metrics_summary": {}, "params_summary": {}, "insights_summary": {}}
    for item in staged:
        field_name = PREVIEW_SUMMARY_FIELDS.get(item.source.kind)
        if not field_name:
            continue
        value = json.loads(storage.read(item.copied.uri, max_bytes=1024**2 + 1))
        if isinstance(value, list) and item.source.kind == "feature_importance":
            value = {"kind": "feature_importance", "items": value}
        if isinstance(value, dict):
            summaries[field_name] = {**summaries[field_name], **value}
    return summaries


def request_cancel(build):
    with transaction.atomic():
        type(build.project).objects.select_for_update().get(pk=build.project_id)
        build = Build.objects.select_for_update().get(pk=build.pk)
        if build.status in {"ready", "failed", "cancelled"}:
            return build
        build.status = "cancelled"
        fields = ["status", "updated_at"]
        if build.backend == "argo":
            build.next_execution_check_at = timezone.now()
            fields.append("next_execution_check_at")
        build.save(update_fields=fields)
        transaction.on_commit(lambda: cancel_build.delay(str(build.public_id)))
    return build


def request_rebuild(build, *, backend, storage=None):
    """Start a new attempt from the current Preview or the original training output."""
    # Only the checks need the lock. The new request validates again, so the inputs are copied
    # with no lock held.
    with transaction.atomic():
        project = type(build.project).objects.select_for_update().get(pk=build.project_id)
        build = Build.objects.select_for_update(of=("self",)).select_related("source_job").get(pk=build.pk)
        if build.deletion_state != "active" or project.deletion_state != "active":
            raise Conflict("This build or project is being deleted.")
        image_missing = build.status == "ready" and not build.image_uri
        registering = build.registration_status == "registering" and not image_missing
        if build.status not in {"ready", "failed", "cancelled"} or registering:
            raise Conflict("Wait for this build and registration to finish before rebuilding.")
        from_job = bool(build.source_job_reference or build.source_job_id)
        if from_job and not build.source_job_id:
            raise Conflict("The original training job has been deleted. Choose a new build source.")
        source_job = build.source_job if from_job else None
        revision = None if from_job else project.preview.revision
    if from_job:
        result, _ = request_training_build(job=source_job, backend=backend, storage=storage)
        return result
    return request_preview_build(project=project, revision=revision, backend=backend, storage=storage)


def request_build_deletion(build, *, enqueue=True):
    from apps.deployment.builds.cleanup import delete_build

    with transaction.atomic():
        project = type(build.project).objects.select_for_update().get(pk=build.project_id)
        build = Build.objects.select_for_update().get(pk=build.pk)
        if project.deletion_state != "active":
            raise Conflict("This project is already being deleted.")
        if build.version_id or build.registration_status in {"registered", "registering"} or build.deployments.exists():
            raise Conflict("A registered or registering build cannot be deleted from build history.")
        if build.deletion_state == "deleting":
            return build
        build.deletion_state = "deleting"
        build.deletion_error = ""
        build.save(update_fields=["deletion_state", "deletion_error", "updated_at"])
        if enqueue:
            transaction.on_commit(lambda: delete_build.delay(str(build.public_id)))
    return build

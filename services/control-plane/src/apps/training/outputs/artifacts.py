import json
import uuid
from pathlib import Path
from typing import Any

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.observability.lifecycle import record_training_event
from apps.training.jobs.models import TrainingJob
from apps.training.outputs.models import TrainingOutput
from common.api.exceptions import Conflict
from common.validation.artifacts import (
    MAX_REFERENCE_DATA_BYTES,
    validate_reference_data_file,
    validate_source_code_file,
)
from common.validation.revisions import validate_output_revision
from infrastructure.storage import S3Storage
from infrastructure.storage.paths import tenant_training_job_prefix, training_output_prefix
from infrastructure.storage.staged_csv import resolve_csv_upload


def verify_training_output(job, storage=None):
    from botocore.config import Config

    from apps.training.jobs.storage_scope import validate_training_uri

    head_storage = storage or S3Storage(
        client_config=Config(connect_timeout=3, read_timeout=5, retries={"max_attempts": 0})
    )
    validate_training_uri(job, head_storage.bucket, "output", job.output_uri)
    if job.tracking.get("output_contract") != 2:
        bucket, key = head_storage.parse_uri(job.output_uri)
        if not head_storage.client.head_object(Bucket=bucket, Key=key).get("ContentLength"):
            raise ValueError("Training output is empty.")
    from apps.training.outputs.index import index_output

    index_output(job, storage or S3Storage())


def serialize_output_asset(output: TrainingOutput, storage=None) -> dict[str, Any]:
    content = None
    if output.kind == "source_code" and output.s3_uri:
        storage = storage or S3Storage()
        try:
            content = storage.read(output.s3_uri, max_bytes=5 * 1024 * 1024).decode("utf-8", errors="replace")
        except Exception:
            content = None

    return {
        "id": str(output.public_id),
        "name": Path(output.relative_path).name,
        "relative_path": output.relative_path,
        "kind": output.kind,
        "checksum": output.checksum or "",
        "size_bytes": output.size_bytes or 0,
        "content_type": output.content_type or "",
        "metadata": output.metadata or {},
        "created_at": output.created_at.isoformat() if output.created_at else "",
        "content": content,
    }


def get_model_output_summary(job: TrainingJob, storage=None) -> dict[str, Any]:
    storage = storage or S3Storage()

    from apps.training.outputs.index import public_outputs

    selection = job.artifact_selection or {}
    selected = {str(a.public_id): a for a in public_outputs(job)}
    model_artifact = selected.get(selection.get("model_id"))
    source_code = None if job.outputs_purged_at else job.outputs.filter(kind="source_code").first()
    reference_data = None if job.outputs_purged_at else job.outputs.filter(kind="reference_data").first()
    metrics, params, insights = {}, {}, {}
    from apps.training.outputs.selection import validate_json

    for role, identifier in selection.get("artifacts", {}).items():
        asset = selected.get(identifier)
        if asset is None:
            raise Conflict("Selected metadata is no longer available.")
        if role == "transformer":
            continue
        parsed = validate_json(storage.read(asset.s3_uri, max_bytes=1024**2 + 1), role)
        if role == "metrics":
            metrics = parsed
        elif role == "params":
            params = parsed
        elif role in {"model_insights", "feature_importance"}:
            insights[role] = parsed
    can_edit = (
        job.status == "completed"
        and not job.outputs_purged_at
        and getattr(job.project, "deletion_state", "active") == "active"
    )
    can_build = can_edit and bool(job.project_id) and (model_artifact is not None)

    resolved_assets: dict[str, dict[str, Any]] = {}
    if model_artifact:
        resolved_assets["source_artifact"] = serialize_output_asset(model_artifact, storage)
    if source_code:
        resolved_assets["source_code"] = serialize_output_asset(source_code, storage)
    if reference_data:
        resolved_assets["reference_data"] = serialize_output_asset(reference_data, storage)
    for role, identifier in selection.get("artifacts", {}).items():
        asset = selected.get(identifier)
        if asset is not None:
            resolved_assets[role] = serialize_output_asset(asset, storage)

    return {
        "job_id": str(job.public_id),
        "project_id": str(job.project.public_id) if job.project_id else None,
        "output_revision": job.output_revision,
        "model_flavor": job.model_flavor,
        "entry_point": job.entry_point or "train.py",
        "requirements_text": job.requirements_text or "",
        "build_requirements_text": job.build_requirements_text,
        "selection": selection,
        "resolved_assets": resolved_assets,
        "available_outputs": [serialize_output_asset(a, storage) for a in public_outputs(job)],
        "label_mapping": serialize_output_asset(selected[selection["artifacts"]["label_mapping"]], storage)
        if selection.get("artifacts", {}).get("label_mapping") in selected
        else None,
        "input_schema": serialize_output_asset(selected[selection["artifacts"]["input_schema"]], storage)
        if selection.get("artifacts", {}).get("input_schema") in selected
        else None,
        "model_artifact": serialize_output_asset(model_artifact, storage) if model_artifact else None,
        "source_code": serialize_output_asset(source_code, storage) if source_code else None,
        "reference_data": serialize_output_asset(reference_data, storage) if reference_data else None,
        "metrics": metrics,
        "params": params,
        "insights": insights,
        "can_edit": can_edit,
        "can_build": can_build,
        "outputs_purged_at": job.outputs_purged_at.isoformat() if job.outputs_purged_at else None,
    }


def mutate_training_output(*, job: TrainingJob, user, data: dict[str, Any], storage=None) -> dict[str, Any]:
    storage = storage or S3Storage()
    new_uploaded_uris: list[str] = []
    old_uris_to_delete: list[str] = []

    expected_revision = validate_output_revision(data.get("output_revision"))
    if "build_requirements_text" in data:
        requirements = data["build_requirements_text"]
        if not isinstance(requirements, str) or len(requirements.encode()) > 64 * 1024:
            raise ValidationError({"build_requirements_text": "Requirements must be text up to 64 KiB."})
    if job.owner_id != user.pk:
        raise Conflict("This training job is unavailable.")
    if job.status != "completed":
        raise Conflict("Cannot edit output of a job that is not completed.")
    if job.outputs_purged_at:
        raise Conflict("Outputs for this training job have been purged.")
    if job.deletion_requested_at:
        raise Conflict("This training job is being deleted.")
    if expected_revision != job.output_revision:
        raise Conflict("Revision conflict. Please reload latest outputs before saving.")

    remove_assets = data.get("remove_assets") or []
    if isinstance(remove_assets, str):
        try:
            remove_assets = json.loads(remove_assets)
        except Exception:
            remove_assets = [remove_assets]
    remove_assets_set = set(remove_assets)

    source_code_file = data.get("source_code_file")
    reference_data_file = data.get("reference_data_file")
    staged_csv = None
    if "csv_upload_token" in data:
        if reference_data_file is not None:
            raise ValidationError({"reference_data_file": "Send either a CSV file or an upload token."})
        staged_csv = resolve_csv_upload(
            data["csv_upload_token"], job, "training-output", revision=expected_revision,
            error_field="reference_data_file",
        )

    if job.storage_layout == "tenant":
        out_prefix = f"{tenant_training_job_prefix(job.owner.tenant_id, job.public_id)}/output/"
    elif job.storage_project_id:
        out_prefix = training_output_prefix(job.owner.tenant_id, job.storage_project_id, job.public_id)
    else:
        raise Conflict("Training storage identity is unavailable.")

    source_filename = None
    stored_source = None
    ref_filename = None
    stored_ref = None

    try:
        if source_code_file:
            source_filename = validate_source_code_file(source_code_file)
            source_key = f"{out_prefix}supplemental/source/{uuid.uuid4().hex[:8]}_{source_filename}"
            stored_source = storage.put(source_key, source_code_file, "text/x-python")
            new_uploaded_uris.append(stored_source.uri)

        if staged_csv:
            ref_filename = staged_csv.filename
            ref_key = f"{out_prefix}supplemental/reference/{uuid.uuid4().hex}_{ref_filename}"
            stored_ref = staged_csv.promote(storage, ref_key)
            new_uploaded_uris.append(stored_ref.uri)
        elif reference_data_file:
            ref_filename, checksum = validate_reference_data_file(reference_data_file)
            ref_key = f"{out_prefix}supplemental/reference/{uuid.uuid4().hex[:8]}_{ref_filename}"
            stored_ref = storage.upload_fileobj(
                reference_data_file, ref_key, "text/csv", checksum=checksum, size_bytes=reference_data_file.size
            )
            new_uploaded_uris.append(stored_ref.uri)

        with transaction.atomic():
            project = None
            if job.project_id:
                from apps.catalog.models import ModelProject

                project = ModelProject.objects.select_for_update().get(pk=job.project_id)
                if project.deletion_state != "active":
                    raise Conflict("This project is being deleted.")
            job = TrainingJob.objects.select_for_update().get(pk=job.pk)
            if job.owner_id != user.pk:
                raise Conflict("This training job is unavailable.")
            if job.project_id != (project.pk if project else None):
                raise Conflict("The job's project changed. Reload before saving.")
            if job.status != "completed":
                raise Conflict("Cannot edit output of a job that is not completed.")
            if job.outputs_purged_at:
                raise Conflict("Outputs for this training job have been purged.")
            if job.deletion_requested_at:
                raise Conflict("This training job is being deleted.")
            if expected_revision != job.output_revision:
                raise Conflict("Revision conflict. Please reload latest outputs before saving.")

            # Removals
            if "source_code" in remove_assets_set and not stored_source:
                old_source = job.outputs.filter(kind="source_code").first()
                if old_source:
                    if old_source.s3_uri:
                        old_uris_to_delete.append(old_source.s3_uri)
                    old_source.delete()

            if "reference_data" in remove_assets_set and not stored_ref:
                old_ref = job.outputs.filter(kind="reference_data").first()
                if old_ref:
                    if old_ref.s3_uri:
                        old_uris_to_delete.append(old_ref.s3_uri)
                    old_ref.delete()

            # Source code mutation
            if stored_source:
                old_source = job.outputs.filter(kind="source_code").first()
                if old_source:
                    if old_source.s3_uri:
                        old_uris_to_delete.append(old_source.s3_uri)
                    old_source.delete()

                TrainingOutput.objects.create(
                    job=job,
                    kind="source_code",
                    relative_path=source_filename,
                    s3_uri=stored_source.uri,
                    checksum=stored_source.checksum,
                    size_bytes=stored_source.size_bytes,
                    content_type="text/x-python",
                    metadata={
                        "updated_by": getattr(user, "username", getattr(user, "email", "system")),
                        "updated_at": timezone.now().isoformat(),
                    },
                )

            # Reference data mutation
            if stored_ref:
                old_ref = job.outputs.filter(kind="reference_data").first()
                if old_ref:
                    if old_ref.s3_uri:
                        old_uris_to_delete.append(old_ref.s3_uri)
                    old_ref.delete()

                TrainingOutput.objects.create(
                    job=job,
                    kind="reference_data",
                    relative_path=ref_filename,
                    s3_uri=stored_ref.uri,
                    checksum=stored_ref.checksum,
                    size_bytes=stored_ref.size_bytes,
                    content_type="text/csv",
                    metadata={
                        "format": "csv",
                        "updated_by": getattr(user, "username", getattr(user, "email", "system")),
                        "updated_at": timezone.now().isoformat(),
                    },
                )

            if "build_requirements_text" in data:
                job.build_requirements_text = data["build_requirements_text"]
            job.output_revision += 1
            job.save(update_fields=["output_revision", "build_requirements_text", "updated_at"])

            record_training_event(
                job=job,
                event_type="output_mutated",
                message=f"Training outputs updated to Revision #{job.output_revision}",
                metadata={"output_revision": job.output_revision},
            )

            def cleanup_old_objects():
                for uri in old_uris_to_delete:
                    try:
                        storage.delete(uri)
                    except Exception:
                        pass

            transaction.on_commit(cleanup_old_objects)
    except Exception:
        for uri in new_uploaded_uris:
            try:
                storage.delete(uri)
            except Exception:
                pass
        raise

    return get_model_output_summary(job, storage=storage)


def get_job_reference_preview(job: TrainingJob, storage=None) -> dict[str, Any]:
    from io import BytesIO

    from common.validation.artifacts import parse_reference_preview_stream

    storage = storage or S3Storage()
    ref_output = job.outputs.filter(kind="reference_data").first()
    if not ref_output or not ref_output.s3_uri:
        raise ValidationError({"reference_data": "This training job does not have a reference dataset."})
    try:
        if hasattr(storage, "open_stream"):
            body, _, _ = storage.open_stream(ref_output.s3_uri)
            try:
                return parse_reference_preview_stream(body, ref_output.relative_path, max_rows=100)
            finally:
                body.close()
        raw = storage.read(ref_output.s3_uri, max_bytes=MAX_REFERENCE_DATA_BYTES)
        return parse_reference_preview_stream(BytesIO(raw), ref_output.relative_path, max_rows=100)
    except Exception as exc:
        raise ValidationError({"reference_data": "Could not read reference data from storage."}) from exc

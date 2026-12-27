"""Reconcile one logical maintenance run against existing workload owners."""

import uuid
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import NotFound, ValidationError

from common.api.exceptions import Conflict

from apps.ct import datasets, gate, publication, recipes
from apps.ct.candidate import plan_allows, training_reserved
from apps.ct.evidence import event_is_current
from apps.ct.labeling import project_lock
from apps.ct.models import DatasetSnapshot, EvaluationGate, MaintenanceRun
from apps.deployment.builds.registration import request_registration
from apps.deployment.builds.submission import request_cancel, request_training_build
from apps.deployment.builds.tasks import cancel_build
from apps.deployment.models import Deployment
from apps.deployment.serving.rollout import request_deployment
from apps.deployment.serving.rollout_tasks import claim_deployment_stop
from apps.notifications import events
from apps.training.jobs.lifecycle import _submit_job_atomic, cancel_job
from apps.training.jobs.models import TrainingJob
from apps.training.jobs.project_assignment import assign_project
from apps.training.outputs.index import public_outputs
from apps.training.workspace.models import TrainingWorkspace
from infrastructure.storage import S3Storage

GATE_TIMEOUT = timedelta(hours=1)


def run_query():
    return MaintenanceRun.objects.select_related(
        "project__owner", "decision__policy", "decision__window", "expected_deployment__version",
        "expected_deployment__endpoint", "candidate", "training_job", "build", "deployment__version",
        "deployment__endpoint", "previous_deployment__version", "previous_deployment__endpoint",
    )


def start_step(run, step):
    backend = {
        "training": settings.TRAINING_BACKEND,
        "build": settings.BUILD_BACKEND,
        "staging": settings.DEPLOYMENT_BACKEND,
        "gate": settings.CT_GATE_BACKEND,
        "baseline": settings.CT_GATE_BACKEND,
    }.get(step, "control-plane")
    return run.step_attempts.get_or_create(
        step=step, attempt_number=1,
        defaults={"backend": backend, "idempotency_key": f"{run.public_id}/{step}/1",
                  "started_at": timezone.now(), "status": "running"},
    )[0]


def complete_step(run, step, resource=None, status="succeeded"):
    attempt = start_step(run, step)
    attempt.status = status
    attempt.completed_at = timezone.now()
    if resource:
        attempt.workload_uid = str(resource.public_id)
    attempt.save(update_fields=["status", "completed_at", "workload_uid"])


def valid(project, run, event):
    return (
        project.is_active and project.deletion_state == "active" and event_is_current(event)
        and run.state in MaintenanceRun.ACTIVE_STATES
    )


def setup_training(run):
    from apps.ct.recipes import PROFILE_RESOURCES

    policy = run.decision.policy.config
    document = run.recipe.get("document")
    flavor = document["flavor"] if document else ("pytorch" if policy["model"] == "baf-mlp" else "sklearn")
    entrypoint = document["workspace"]["entrypoint"] if document else "train.py"
    max_seconds = document["resources"]["max_runtime_seconds"] if document else 3600
    if document:
        profile_id = document["resources"].get("cpu_profile", "medium")
        vcpu, memory_mb = PROFILE_RESOURCES.get(profile_id, (2, 4096))
        accel_type = document["resources"].get("accelerator_type", "none")
        accel_model = (
            document["resources"].get("accelerator_model", "")
            if (accel_type == "gpu" and settings.TRAINING_BACKEND == "argo")
            else ""
        )
        resources = {
            "vcpu": vcpu, "memory_mb": memory_mb,
            "accelerator_type": accel_type, "accelerator_count": 1 if accel_type == "gpu" else 0,
            "accelerator_model": accel_model,
        }
    else:
        resources = policy.get("training_resources", {"vcpu": 4, "memory_mb": 8192} if flavor == "pytorch"
                               else {"vcpu": 2, "memory_mb": 4096})
    key = uuid.uuid5(run.public_id, "training/1")
    workspace, _ = TrainingWorkspace.objects.get_or_create(
        public_id=uuid.uuid5(run.public_id, "workspace"),
        defaults={"owner": run.project.owner, "entry_point": entrypoint, "model_flavor": flavor},
    )
    job, _ = TrainingJob.objects.get_or_create(
        run_key=key,
        defaults={
            "project": run.project, "owner": run.project.owner, "workspace": workspace, "backend": settings.TRAINING_BACKEND,
            "storage_layout": "tenant", "entry_point": entrypoint, "input_revision": workspace.revision,
            "model_flavor": flavor, **resources,
            "max_runtime_seconds": min(max_seconds, settings.TRAINING_MAX_RUNTIME_SECONDS),
            "submission_token": uuid.uuid5(run.public_id, "input/1"),
        },
    )
    run.training_job = job
    run.state = "running"
    run.save(update_fields=["training_job", "state", "updated_at"])
    run.decision.training_job = job
    run.decision.save(update_fields=["training_job"])
    start_step(run, "snapshot")


def prepare_training(event, run, storage):
    from apps.ct.recipes import PROFILE_RESOURCES
    from apps.training.resources.local_capacity import require_capacity

    job = run.training_job
    document = run.recipe.get("document")
    preferred = document["resources"].get("cpu_profile", "medium") if document else ("large" if job.model_flavor == "pytorch" else "medium")
    capacity = require_capacity(force=True) if job.backend == "docker" else None
    verified_gpu_id = ""
    if capacity is not None:
        profile = next((row for row in capacity["cpu_profiles"] if row["id"] == preferred), capacity["cpu_profiles"][-1])
        if job.accelerator_type == "gpu":
            gpus = capacity.get("gpus") or []
            if not gpus:
                return fail(event, run, "candidate_gpu_unavailable")
            verified_gpu_id = gpus[0]["id"]
    else:
        matched_id = next((name for name, pair in PROFILE_RESOURCES.items() if pair == (job.vcpu, job.memory_mb)), "")
        profile = {"id": matched_id, "vcpu": job.vcpu, "memory_mb": job.memory_mb}
    if publication.self_service(run):
        if profile["id"] != preferred:
            return fail(event, run, "candidate_cpu_profile_unavailable")
        if job.max_runtime_seconds * profile["vcpu"] > run.decision.policy.config["compute_budget"]["max_vcpu_seconds"]:
            return fail(event, run, "compute_quota_exceeded")
    prepared = datasets.prepare_run(run, job, storage)
    with transaction.atomic():
        if job.backend == "argo":
            from apps.training.resources.quota import lock_owner

            lock_owner(job.owner_id)
        project = project_lock(run.project_id)
        run = MaintenanceRun.objects.select_for_update().get(pk=run.pk)
        if not valid(project, run, event):
            return True
        if not publication.expected(project, run):
            return publication.finish(run, "superseded", "expected_champion_changed")
        current = TrainingJob.objects.select_for_update().get(pk=job.pk)
        if not current.submitted_at:
            entry = run.recipe["files"][current.entry_point]
            dataset = DatasetSnapshot.objects.create(
                project=project, role="retrain", source_window=run.decision.window,
                manifest_uri=prepared["code"]["uri"], manifest_checksum=prepared["code"]["sha256"],
                schema_checksum=run.decision.policy.config["pilot_model"]["champion"]["feature_schema_sha256"],
                code_checksum=entry["sha256"], code_snapshot_uri=entry["uri"],
                recipe_version=run.recipe["sha256"] if document else "ct-b4-v1",
                row_count=prepared["retrain_rows"], sealed_at=timezone.now(),
                metadata={"new_train_labels": prepared["new_labels"], "source_snapshot_id": (document["workspace"]["snapshot_id"] or run.recipe["id"]) if document else run.recipe["source_snapshot_id"]},
            )
            current.code_snapshot_uri = prepared["code"]["uri"]
            current.output_uri = prepared["output_uri"]
            current.requirements_text = prepared["requirements"]
            current.vcpu = profile["vcpu"]
            current.memory_mb = profile["memory_mb"]
            if verified_gpu_id:
                current.local_gpu_id = verified_gpu_id
            current.save(update_fields=["code_snapshot_uri", "output_uri", "requirements_text", "vcpu", "memory_mb", "local_gpu_id", "updated_at"])
            _submit_job_atomic(current, verified_gpu_id=verified_gpu_id, local_capacity=capacity)
            run.dataset_snapshot = dataset
            # Requirements belong to the Training Job. The run stores only immutable references.
            run.recipe = {**run.recipe, "prepared": {key: prepared[key] for key in ("code", "gate") if key in prepared}}
            run.save(update_fields=["recipe", "dataset_snapshot", "updated_at"])
            complete_step(run, "snapshot")
            start_step(run, "training")
    return False


def declared_outputs(job, declared):
    from pathlib import PurePosixPath
    from rest_framework.exceptions import ValidationError

    from common.validation.transformer import validate_transformer_file

    found = {}
    roles = {name: role for role, name in declared.items()}
    if len(roles) != len(declared):
        raise ValueError("Declared CT output roles must have distinct filenames.")
    for asset in public_outputs(job):
        role = roles.get(PurePosixPath(asset.relative_path).name)
        if not role:
            continue
        if role in found:
            raise ValueError("Training produced more than one artifact for a declared role.")
        if role == "model":
            if asset.metadata.get("group") != "model":
                raise ValueError("Declared CT model output is not a supported model.")
        elif role == "transformer":
            if asset.metadata.get("group") != "metadata":
                raise ValueError("Declared CT transformer output must come from Metadata outputs.")
            try:
                validate_transformer_file(asset.relative_path, asset.size_bytes)
            except ValidationError as exc:
                raise ValueError("Declared CT transformer output is not a supported transformer artifact.") from exc
        elif asset.metadata.get("group") != "metadata" or not asset.relative_path.endswith(".json"):
            raise ValueError("Declared CT metadata output is not JSON.")
        found[role] = str(asset.public_id)
    if found.keys() != declared.keys():
        raise ValueError("Training did not produce the required CT artifacts.")
    return found


def select_training_outputs(run):
    from pathlib import PurePosixPath

    job = run.training_job
    document = run.recipe.get("document")
    if document:
        selection = declared_outputs(job, document["outputs"])
        return assign_outputs(run, selection.pop("model"), selection)
    baf = job.model_flavor == "pytorch"
    names = {"input_schema": "input_schema.json", "label_mapping": "label_mapping.json", "calibration": "calibration.json",
             "metrics": "metrics.json"}
    if baf:
        names["transformer"] = "preprocessor.skops"
    expected = {*names.values(), "model.pt" if baf else "model.joblib"}
    outputs = {}
    for asset in public_outputs(job):
        name = PurePosixPath(asset.relative_path).name
        if name not in expected:
            continue
        if name in outputs:
            raise ValueError("Training produced more than one artifact for a pinned role.")
        outputs[name] = str(asset.public_id)
    if expected - outputs.keys():
        raise ValueError("Training did not produce the required CT artifacts.")
    selection = {slot: outputs[name] for slot, name in names.items()}
    model = outputs["model.pt" if baf else "model.joblib"]
    return assign_outputs(run, model, selection)


def assign_outputs(run, model, selection):
    job = run.training_job
    if (
        job.artifact_selection.get("model_id") == model and job.artifact_selection.get("artifacts") == selection
        and job.project_id == run.project_id
    ):
        return job
    return assign_project(job=job, actor=run.project.owner, data={
        "project_id": run.project.public_id, "output_revision": job.output_revision, "model_id": model,
        "artifacts": selection,
    })


def build_candidate(event, run, storage):
    job = select_training_outputs(run)
    options = {"maintenance_run_id": run.pk} if publication.self_service(run) else {}
    build, _ = request_training_build(
        job=job, backend=settings.BUILD_BACKEND, output_revision=job.output_revision, storage=storage, **options,
    )
    with transaction.atomic():
        project = project_lock(run.project_id)
        run = MaintenanceRun.objects.select_for_update().get(pk=run.pk)
        if valid(project, run, event) and not run.build_id:
            run.build = build
            run.save(update_fields=["build", "updated_at"])
            complete_step(run, "training", job)
            start_step(run, "build")
    return False


def stage_candidate(project, run):
    candidate = run.build.version
    if not candidate or candidate.project_id != project.pk or candidate.deletion_requested:
        raise ValueError("The registered Candidate is no longer available.")
    run.candidate = candidate
    run.deployment = request_deployment(run.build, settings.DEPLOYMENT_BACKEND, staging=True)
    run.state = "awaiting_gate"
    run.save(update_fields=["candidate", "deployment", "state", "updated_at"])
    complete_step(run, "build", run.build)
    start_step(run, "staging")


def start_gate(run, ref=None, historical=None):
    if ref is None:
        ref = run.recipe["prepared"]["gate"]
    else:
        run.recipe = {**run.recipe, "prepared": {**run.recipe["prepared"], "gate": ref, "historical_holdout": historical}}
        run.save(update_fields=["recipe", "updated_at"])
    snapshot = DatasetSnapshot.objects.create(
        project=run.project, source_window=run.decision.window, role="gate",
        manifest_uri=ref["uri"], manifest_checksum=ref["sha256"],
        schema_checksum=run.dataset_snapshot.schema_checksum, row_count=ref["rows"], sealed_at=timezone.now(),
    )
    policy = run.decision.policy.config
    EvaluationGate.objects.create(
        run=run, champion_id=run.expected_champion_id, candidate_id=run.candidate_id, gate_snapshot=snapshot,
        status="running", metric_name=policy["pilot_model"]["gate"]["metric"],
        margin=policy["gate_limits"]["minimum_primary_improvement"],
    )
    complete_step(run, "staging", run.deployment)
    start_step(run, "gate")


def observe_gate(event, run, storage):
    is_baseline = run.evaluation_gate.status == "pass"
    step = "baseline" if is_baseline else "gate"
    attempt = run.step_attempts.get(step=step, attempt_number=1)
    if timezone.now() >= attempt.started_at + GATE_TIMEOUT:
        return fail(event, run, f"{step}_deadline_exceeded")
    container, result, checksum = gate.inspect_or_dispatch(run, attempt, storage)
    baseline = publication.prepare_baseline(run, result, storage) if is_baseline and result and result["status"] == "scored" else None
    with transaction.atomic():
        project = project_lock(run.project_id)
        run = MaintenanceRun.objects.select_for_update().get(pk=run.pk)
        if not valid(project, run, event):
            return True
        if not publication.expected(project, run):
            return publication.finish(run, "superseded", "expected_champion_changed")
        attempt.workload_uid = container
        attempt.dispatched_at = attempt.dispatched_at or timezone.now()
        if result is None:
            attempt.save(update_fields=["workload_uid", "dispatched_at"])
            return False
        attempt.completed_at = timezone.now()
        attempt.status = "failed" if result["status"] == "error" else "succeeded"
        attempt.save(update_fields=["workload_uid", "dispatched_at", "completed_at", "status"])
        if is_baseline:
            if baseline is None:
                if result.get("reason") == "InputRejected":
                    return publication.finish(run, "failed", "baseline_input_rejected")
                return publication.finish(run, "failed", "candidate_baseline_unavailable")
            run.candidate_baseline = baseline
            run.state = "awaiting_update"
            run.save(update_fields=["candidate_baseline", "state", "updated_at"])
            if publication.manual(run):
                events.notify_ct_approval_needed(run)
            return False
        review = run.evaluation_gate
        review.status, review.reason = gate.verdict(result, run.decision.policy.config["gate_limits"])
        review.evaluated_at = timezone.now()
        if checksum:
            review.evidence_uri = gate.result_uri(run, attempt, storage)
            review.evidence_checksum = checksum
        if result["status"] == "scored":
            review.candidate_value = result["gate"]["candidate"]["primary"]
            review.champion_value = result["gate"]["champion"]["primary"]
            review.delta = review.candidate_value - review.champion_value
            review.historical_result = result["historical_holdout"]
        review.save()
        events.notify_ct_gate_result(run)
        if review.status == "pass":
            if publication.stops_at_candidate(run):
                return publication.finish(run, "held", "gate_passed_candidate_only")
            if run.recipe.get("session_id"):
                run.state = "awaiting_update"
                run.save(update_fields=["state", "updated_at"])
                if publication.manual(run):
                    events.notify_ct_approval_needed(run)
                return False
            start_step(run, "baseline")
            return False
        return publication.finish(run, "held" if review.status == "hold" else "failed", review.reason)


def fail(event, observed, reason):
    with transaction.atomic():
        project = project_lock(observed.project_id)
        run = MaintenanceRun.objects.select_for_update().get(pk=observed.pk)
        if not valid(project, run, event):
            return True
        if EvaluationGate.objects.filter(run=run, status="running").update(
            status="error", reason=reason, evaluated_at=timezone.now(),
        ):
            events.notify_ct_gate_result(run)
        run.step_attempts.filter(status="running").update(status="failed", completed_at=timezone.now(), error_message=reason)
        return publication.finish(run, "failed", reason)


def advance(event):
    observed = run_query().filter(project_id=event.project_id, public_id=event.aggregate_id).first()
    if not observed:
        return True
    try:
        return advance_run(event, observed)
    except (NotFound, Conflict) as exc:
        if not publication.self_service(observed):
            raise
        return fail(event, observed, str(exc.get_codes())[:80])
    except (ValueError, ValidationError, KeyError) as exc:
        # Validation failures are terminal. Storage/dispatch outages remain retryable through the outbox.
        return fail(event, observed, type(exc).__name__)


def advance_run(event, run):
    with transaction.atomic():
        project = project_lock(run.project_id)
        current = MaintenanceRun.objects.select_for_update().get(pk=run.pk)
        if not valid(project, current, event):
            return True
        if publication.self_service(current) and current.state != "verifying_cutover":
            if not recipes.enabled(project):
                return publication.finish(current, "held", "candidate_execution_disabled")
            if not plan_allows(project, current.decision.policy):
                return publication.finish(current, "held", "candidate_plan_limit_exceeded")
            if publication.live_self_service(current) and not publication.revision_current(project, current):
                return publication.finish(current, "superseded", "revision_changed")
            if publication.self_service_live_auto(current) and not project.owner.has_perm("ct.auto_cutover"):
                return publication.finish(current, "held", "auto_cutover_permission_revoked")
        if current.state != "verifying_cutover":
            if not publication.expected(project, current):
                return publication.finish(current, "superseded", "expected_champion_changed")
            if current.deadline_at and current.deadline_at <= timezone.now():
                return publication.finish(current, "expired", "episode_deadline_exceeded")
        if not current.training_job_id:
            setup_training(current)
            return False
        if current.build_id and not current.candidate_id and current.build.version_id:
            stage_candidate(project, current)
            return False
        if current.state == "awaiting_gate" and current.deployment.status == "succeeded" and not EvaluationGate.objects.filter(run=current).exists():
            if not publication.self_service(current):
                start_gate(current)
                return False
    if run.state == "verifying_cutover":
        return publication.probe(event, run)
    if run.state == "awaiting_update":
        if publication.manual(run) and not run.recipe.get("approval"):
            return False
        if not publication.runtime_healthy(run.deployment):
            return fail(event, run, "candidate_readiness_lost")
        if not publication.runtime_healthy(run.expected_deployment):
            return fail(event, run, "rollback_target_unavailable_before_cutover")
        return publication.cutover(event, run)
    job = run.training_job
    if job.status in {"failed", "cancelled"} or job.deletion_requested_at:
        return fail(event, run, "training_failed_or_cancelled")
    storage = S3Storage()
    if not job.submitted_at:
        return prepare_training(event, run, storage)
    if job.status != "completed":
        return False
    if not run.build_id:
        return build_candidate(event, run, storage)
    if run.build.status in {"failed", "cancelled"} or run.build.registration_status == "failed":
        return fail(event, run, "build_or_registration_failed")
    if run.build.status == "ready" and not run.build.version_id:
        request_registration(run.build)
        return False
    if not run.deployment_id:
        return False
    if run.deployment.status == "pending" and run.deployment.updated_at < timezone.now() - timedelta(seconds=30):
        from apps.deployment.serving.rollout import _enqueue

        _enqueue(run.deployment)
    if run.deployment.status in {"failed", "stopped", "unconfirmed"}:
        return fail(event, run, "candidate_readiness_failed")
    if run.deployment.status == "succeeded":
        if publication.self_service(run) and not EvaluationGate.objects.filter(run=run).exists():
            ref, historical = datasets.prepare_candidate_gate(run, storage)
            baseline_inputs = datasets.prepare_candidate_baseline(run, storage) if publication.live_self_service(run) else {}
            with transaction.atomic():
                project = project_lock(run.project_id)
                current = MaintenanceRun.objects.select_for_update().get(pk=run.pk)
                if valid(project, current, event) and publication.expected(project, current):
                    if not EvaluationGate.objects.filter(run=current).exists():
                        current.recipe = {**current.recipe, "prepared": {**current.recipe["prepared"], **baseline_inputs}}
                        start_gate(current, ref, historical)
            return False
        return observe_gate(event, run, storage)
    return False


def cleanup(event):
    run = run_query().filter(project_id=event.project_id, public_id=event.aggregate_id).first()
    if not run or run.state in MaintenanceRun.ACTIVE_STATES:
        return True
    if publication.self_service(run) and run.project.ct_outbox_events.filter(
        kind="maintenance", aggregate_id=run.public_id, lease_until__gt=timezone.now(),
    ).exists():
        return False
    for attempt in run.step_attempts.filter(step__in=("gate", "baseline")):
        if gate.remove(run, attempt) is False:
            return False
    with transaction.atomic():
        project = project_lock(run.project_id)
        if not event_is_current(event) or project.deletion_state != "active":
            return True
        # Keep the two runtimes for operator recovery when rollback was unsafe.
        keep_previous = run.error_message == "rollback_target_unavailable"
        for deployment in Deployment.objects.select_for_update(of=("self",)).select_related("version").filter(
            pk__in=[run.deployment_id, None if keep_previous else run.previous_deployment_id],
        ):
            if deployment.pk != project.active_deployment_id and deployment.status != "stopped":
                claim_deployment_stop(project, deployment)
        if run.training_job_id and run.training_job.status not in {"completed", "cancelled", "failed"}:
            if run.training_job.submitted_at:
                cancel_job(run.training_job)
            else:
                TrainingJob.objects.filter(pk=run.training_job_id, submitted_at__isnull=True).update(
                    status="cancelled", completed_at=timezone.now(),
                )
        stopped = True
        if run.training_job_id:
            builds = run.training_job.builds
            if publication.self_service(run):
                for build_id in builds.filter(status="cancelled", completed_at__isnull=True).values_list("public_id", flat=True):
                    transaction.on_commit(lambda public_id=build_id: cancel_build.delay(str(public_id)))
            for build in builds.exclude(status__in=("ready", "failed", "cancelled")):
                request_cancel(build)
            if publication.self_service(run):
                stopped = not builds.filter(status="cancelled", completed_at__isnull=True).exists()
                stopped = stopped and not training_reserved(run.training_job.public_id)
        run.step_attempts.filter(status="running").update(status="cancelled", completed_at=timezone.now())
    return stopped


def invalidate(event):
    from apps.deployment.serving.model_server_cache import invalidate_model_server_cache

    run = run_query().filter(project_id=event.project_id, public_id=event.aggregate_id).first()
    if run:
        for version in (run.expected_champion, run.candidate):
            if version:
                invalidate_model_server_cache(str(version.public_id), retry_errors=True)
    return True

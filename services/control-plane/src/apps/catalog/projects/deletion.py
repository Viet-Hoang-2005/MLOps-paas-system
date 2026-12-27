from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.catalog.models import DatasetReference, ModelProject
from apps.deployment.models import Deployment
from apps.deployment.serving.model_server_cache import invalidate_model_server_cache
from apps.notifications.events import notify_project_deleted
from apps.observability.execution.argo_stops import unconfirmed_argo_deployment_stops
from common.telemetry.logging import record_transition
from infrastructure.execution.cleanup_backends import project_cleanup_backend
from infrastructure.images.references import temporary_image_reference
from infrastructure.storage import S3Storage
from infrastructure.storage.paths import preview_staging_prefix, project_prefix


def request_project_deletion(project):
    """Disable a project before retryable hard cleanup."""
    with transaction.atomic():
        project = ModelProject.objects.select_for_update().get(pk=project.pk)
        if project.deletion_state == "deleted":
            return project
        if project.deletion_state == "deleting":
            return project
        if project.deletion_state == "delete_failed":
            project.deletion_error = ""
        project.deletion_state = "deleting"
        project.is_active = False
        project.save(update_fields=["deletion_state", "deletion_error", "is_active", "updated_at"])
        transaction.on_commit(lambda: notify_project_deleted(project), robust=True)
        transaction.on_commit(lambda: _enqueue(project))
    return project


def _enqueue(project):
    from apps.catalog.projects.tasks import execute_project_deletion

    result = execute_project_deletion.delay(str(project.public_id))
    ModelProject.objects.filter(pk=project.pk).update(deletion_task_id=result.id)


def project_cleanup_manifest(project):
    deployments = list(Deployment.objects.filter(version__project=project).select_related("build", "endpoint"))
    builds = list(project.builds.all())
    image_uris = sorted(
        {
            image_uri
            for build in builds
            for image_uri in (
                build.image_uri,
                temporary_image_reference(project.public_id, build.public_id),
            )
            if image_uri
        }
    )
    container_names = sorted(
        {
            getattr(deployment, "endpoint", None).runtime_name
            if getattr(deployment, "endpoint", None) and deployment.endpoint.runtime_name
            else f"deploy-{deployment.public_id}"
            for deployment in deployments
        }
    )
    from apps.drift.models import DriftRun

    jobs = [
        *[f"build-{build.public_id}" for build in builds],
        *[f"training-{value}" for value in project.training_jobs.values_list("public_id", flat=True)],
        *[
            f"drift-{value}"
            for value in DriftRun.objects.filter(monitor__version__project=project).values_list("public_id", flat=True)
        ],
    ]
    return {"container_names": container_names, "job_container_names": jobs, "image_uris": image_uris}


def _ct_writes_in_progress(project):
    from apps.drift.models import DriftRun

    now = timezone.now()
    return project.ct_outbox_events.filter(completed_at__isnull=True, lease_until__gt=now).exists() or (
        project.scoring_sessions.filter(lease_expires_at__gt=now).exists()
    ) or (
        project.baseline_runs.filter(lease_until__gt=now).exists()
    ) or (
        DriftRun.objects.filter(
            monitor__version__project=project, monitor__ct_managed=True,
            execution_check_lease_until__gt=now, status__in=("pending", "queued", "running"),
        ).exists()
    )


@transaction.atomic
def stop_project_replay(project):
    from apps.ct.labeling import release
    from apps.ct.models import LabelRequest
    from apps.experiments.models import MATRIX_TERMINAL, REPLAY_TERMINAL
    from apps.scoring.models import TERMINAL_STATES

    project = ModelProject.objects.select_for_update().get(pk=project.pk)
    if _ct_writes_in_progress(project):
        return False
    now = timezone.now()
    if project.replay_sessions.filter(feedback_until__gt=now).exists():
        return False
    for request in LabelRequest.objects.filter(window__project=project, status="pending"):
        release(request, key=f"project-delete:{project.public_id}")
    project.replay_sessions.exclude(state__in=REPLAY_TERMINAL).update(
        state="stopped", wait_reason="", checked_at=now,
    )
    matrices = project.replay_matrices.exclude(state__in=MATRIX_TERMINAL)
    from apps.experiments.models import ReplayMatrixCell

    ReplayMatrixCell.objects.filter(matrix__in=matrices, state__in=("queued", "running")).update(
        state="stopped", updated_at=now,
    )
    matrices.update(state="stopped", finished_at=now, updated_at=now)
    project.scoring_sessions.exclude(state__in=TERMINAL_STATES).update(
        state="stopped", stop_reason="project_deleting", lease_token=None, lease_expires_at=None, updated_at=now,
    )
    return True


def check_replay_protection(project):
    from apps.experiments.models import ReplayMatrixCell

    if ReplayMatrixCell.objects.filter(scenario_input__project=project).exclude(matrix__project=project).exists():
        raise ValidationError({"project": "Replay scenario is referenced by another Project."})


def run_project_cleanup(project):
    if project.deletion_state != "deleting":
        raise ValidationError({"project": "Project deletion is not active."})
    check_replay_protection(project)
    if not stop_project_replay(project):
        return {"dispatched": True, "waiting_for_stop": True}
    if not _stop_project_jobs(project):
        return {"dispatched": True, "waiting_for_stop": True}
    if not project.owner.purge_started_at:
        from apps.training.jobs.storage_migration import migrate_project_storage

        migrate_project_storage(project)
    return project_cleanup_backend().run(project, project_cleanup_manifest(project))


def _stop_project_jobs(project):
    from apps.ct.gate import remove as remove_gate
    from apps.ct.models import MaintenanceStepAttempt
    from apps.drift.models import DriftRun
    from infrastructure.execution import build_backend, deployment_backend, drift_backend, training_backend

    confirmed = True
    for attempt in MaintenanceStepAttempt.objects.filter(
        run__project=project, step__in=("gate", "baseline"),
    ).select_related("run__project__owner"):
        if remove_gate(attempt.run, attempt) is False:
            confirmed = False
    builds = project.builds.filter(
        Q(backend="argo", argo_stop_confirmed_at__isnull=True)
        & (Q(started_at__isnull=False) | Q(execution_deadline_at__isnull=False) | Q(execution_completed_at__isnull=False))
        | ~Q(status__in=("ready", "failed", "cancelled"))
    )
    for build in builds:
        result = build_backend(build.backend).cancel(build)
        if build.backend == "argo" and (not isinstance(result, dict) or not result.get("confirmed")):
            confirmed = False
            continue
        type(build).objects.filter(pk=build.pk).exclude(status__in=("ready", "failed", "cancelled")).update(
            status="cancelled", completed_at=timezone.now()
        )
    for job in project.training_jobs.exclude(status__in=("completed", "failed", "cancelled")):
        result = training_backend(job.backend).cancel(job)
        if job.backend == "argo" and (not isinstance(result, dict) or not result.get("confirmed")):
            confirmed = False
            continue
        type(job).objects.filter(pk=job.pk).exclude(status__in=("completed", "failed", "cancelled")).update(
            status="cancelled",
            completed_at=timezone.now(),
            execution_stop_requested=True,
            observation_status="cleanup_pending",
            next_execution_check_at=timezone.now(),
        )
    for deployment in unconfirmed_argo_deployment_stops(project):
        result = deployment_backend("argo").stop(deployment)
        if not isinstance(result, dict) or not result.get("confirmed"):
            confirmed = False
    for run in (
        DriftRun.objects.filter(monitor__version__project=project)
        .filter(
            Q(monitor__backend="argo", argo_stop_confirmed_at__isnull=True)
            | Q(status__in=("pending", "queued", "running"))
        )
        .exclude(status__in=("completed", "skipped", "failed"), runtime_started_at__isnull=True, external_run_id="")
    ):
        backend = drift_backend(run.monitor.backend)
        result = backend.cancel(run)
        if run.monitor.backend == "argo" and (not isinstance(result, dict) or not result.get("confirmed")):
            confirmed = False
            continue
        DriftRun.objects.filter(pk=run.pk, status__in=("pending", "queued", "running")).update(
            status="cancelled", completed_at=timezone.now()
        )
    return confirmed


def finalize_project_deletion(project, *, storage=None):
    """Remove owned objects and DB aggregates, leaving unrelated projects untouched."""
    if project.deletion_state != "deleting":
        raise ValidationError({"project": "Project deletion is not active."})
    if _ct_writes_in_progress(project):
        raise ValidationError({"project": "CT work has not stopped. Retry project cleanup."})
    # Cover cleanup tasks queued before the deletion guard was introduced.
    if project.training_jobs.exclude(storage_layout="tenant").exists():
        raise ValidationError({"project": "Project cleanup cannot delete legacy training job history."})
    if project.training_jobs.exclude(status__in=("completed", "failed", "cancelled")).exists():
        raise ValidationError({"project": "Training cancellation has not completed; retry project cleanup."})
    from apps.training.jobs.logs import delete_training_logs
    from apps.training.jobs.storage_scope import training_prefix_for
    from apps.training.resources.local_capacity import release as release_local_training
    from apps.training.workspace.models import TrainingWorkspace

    check_replay_protection(project)
    storage = storage or S3Storage()
    candidate_jobs = list(project.training_jobs.filter(
        maintenance_decisions__policy__config__execution_mode__in=("candidate_only", "live_automation"),
    ).select_related("owner"))
    for job in candidate_jobs:
        storage.delete_prefix(f"{training_prefix_for(job)}/")
        delete_training_logs(job.public_id)
    storage.delete_prefix(project_prefix(project.owner.tenant_id, project.public_id))
    storage.delete_prefix(preview_staging_prefix(project.owner.tenant_id, project.public_id))
    with transaction.atomic():
        project = ModelProject.objects.select_for_update().get(pk=project.pk)
        from apps.ct import models as ct
        from apps.drift.models import DriftMonitor, DriftRun
        from apps.notifications.models import Notification
        from apps.observability.models import EventOutbox, LifecycleEvent
        from apps.registry.models import RegistryAlias
        from infrastructure.redis import redis_client

        aggregates = [
            project.public_id,
            *project.versions.values_list("public_id", flat=True),
            *project.builds.values_list("public_id", flat=True),
            *Deployment.objects.filter(version__project=project).values_list("public_id", flat=True),
            *DriftRun.objects.filter(monitor__version__project=project).values_list("public_id", flat=True),
        ]
        redis = redis_client()
        keys = [
            *[f"build_logs:{value}" for value in project.builds.values_list("public_id", flat=True)],
            *[
                f"deployment_logs:{value}"
                for value in Deployment.objects.filter(version__project=project).values_list("public_id", flat=True)
            ],
            *[
                f"drift_logs:{value}"
                for value in DriftRun.objects.filter(monitor__version__project=project).values_list(
                    "public_id", flat=True
                )
            ],
        ]
        if keys:
            redis.delete(*keys)
        for version_id in project.versions.values_list("public_id", flat=True):
            invalidate_model_server_cache(str(version_id))
        project.replay_matrices.all().delete()
        ct.EvaluationGate.objects.filter(run__project=project).delete()
        ct.MaintenanceRun.objects.filter(project=project).delete()
        ct.MaintenanceDecision.objects.filter(window__project=project).delete()
        ct.Feedback.objects.filter(prediction__project=project).delete()
        ct.LabelLedgerEntry.objects.filter(budget__project=project).delete()
        ct.LabelRequest.objects.filter(window__project=project).delete()
        ct.EvidenceWindow.objects.filter(project=project).delete()
        ct.CTServingPeriod.objects.filter(policy__project=project).delete()
        ct.DatasetSnapshot.objects.filter(project=project).delete()
        ct.LabelBudget.objects.filter(project=project).delete()
        ct.MaintenancePolicy.objects.filter(project=project).delete()
        # Frozen inputs, label uploads and staging share project_prefix. Late PUTs have their own cleanup receipt.
        DatasetReference.objects.filter(dataset__project=project).delete()
        project.datasets.all().delete()
        DriftMonitor.objects.filter(version__project=project).delete()
        RegistryAlias.objects.filter(project=project).delete()
        Deployment.objects.filter(version__project=project).delete()
        Notification.objects.filter(metadata__project_id=str(project.public_id)).delete()
        EventOutbox.objects.filter(aggregate_id__in=aggregates).delete()
        training_ids = project.training_jobs.values_list("public_id", flat=True)
        LifecycleEvent.objects.filter(
            project=project, aggregate_type="training_job", aggregate_id__in=training_ids
        ).update(project=None)
        LifecycleEvent.objects.filter(project=project).delete()
        for job in candidate_jobs:
            workspace_id = job.workspace_id
            release_local_training(job)
            job.delete()
            TrainingWorkspace.objects.filter(
                pk=workspace_id, jobs__isnull=True, entries__isnull=True, secrets__isnull=True,
            ).delete()
        record_transition(project, "deleted")
        project.delete()
    return project


def mark_project_deletion_failed(project, error):
    project.deletion_state = "delete_failed"
    project.deletion_error = str(error)[:12000]
    project.save(update_fields=["deletion_state", "deletion_error", "updated_at"])
    record_transition(
        project,
        "delete_failed",
        reason="Project cleanup failed",
        error_type=type(error).__name__ if isinstance(error, Exception) else None,
        exc_info=(type(error), error, error.__traceback__) if isinstance(error, Exception) else None,
    )
    return project

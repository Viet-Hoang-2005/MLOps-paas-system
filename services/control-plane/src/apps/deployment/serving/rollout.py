from django.db import transaction
from rest_framework.exceptions import ValidationError

from apps.deployment.models import Deployment
from apps.deployment.serving.rollout_tasks import (
    STOP_CLAIMABLE,
    _sync_ct_champion,
    claim_deployment_stop,
    execute_deployment,
    stop_deployment,
)
from common.api.exceptions import Conflict
from common.telemetry.logging import runtime_line
from infrastructure.execution import deployment_backend


def request_deployment(build, backend, *, staging=False, display_name=""):
    with transaction.atomic():
        from apps.catalog.models import ModelProject

        project = ModelProject.objects.select_for_update().get(pk=build.project_id)
        if project.deletion_state != "active":
            raise ValidationError({"project": "This project is being deleted."})
        if Deployment.objects.filter(
            version__project=project, status__in=("pending", "deploying", "unconfirmed")
        ).exists():
            raise Conflict("A deployment is already in progress for this project.")
        build = type(build).objects.select_for_update().get(pk=build.pk)
        if build.status != "ready" or build.version_id is None:
            raise ValidationError({"build": "Only a ready build can be deployed."})
        if build.version.deletion_requested:
            raise Conflict("This model version is being deleted.")
        if not staging and build.source_job_reference and project.maintenance_runs.filter(
            training_job__public_id=build.source_job_reference, decision__policy__config__execution_mode="candidate_only",
        ).exclude(state="applied", candidate=build.version).exists():
            raise Conflict("A Replay Candidate must be deployed through manual approval.")
        if staging and backend not in {"docker", "argo"}:
            raise ValidationError({"backend": "CT staging requires Docker or Argo."})
        deployment = Deployment.objects.create(
            version=build.version,
            build=build,
            display_name=display_name,
            backend=backend,
            status="pending",
            is_staging=staging,
        )
        transaction.on_commit(lambda: _enqueue(deployment), robust=staging)
    return deployment


def _enqueue(deployment):
    result = execute_deployment.delay(str(deployment.public_id))
    Deployment.objects.filter(pk=deployment.pk).update(celery_task_id=result.id)


def request_stop(deployment):
    from apps.catalog.models import ModelProject

    with transaction.atomic():
        project = ModelProject.objects.select_for_update().get(pk=deployment.version.project_id)
        deployment = Deployment.objects.select_for_update(of=("self",)).select_related("version").get(pk=deployment.pk)
        if project.maintenance_runs.filter(state="verifying_cutover", previous_deployment=deployment).exists():
            raise Conflict("The previous Champion is retained for rollback.")
        claim_deployment_stop(project, deployment)
    return deployment


def delete_deployment(deployment):
    """Stop any active/unstopped runtime and then delete the deployment record."""
    from apps.catalog.models import ModelProject
    from apps.deployment.models import Endpoint
    from apps.deployment.serving.model_server_cache import invalidate_model_server_cache

    with transaction.atomic():
        project = ModelProject.objects.select_for_update().get(pk=deployment.version.project_id)
        locked = Deployment.objects.select_for_update(of=("self",)).select_related("version").get(pk=deployment.pk)
        if project.maintenance_runs.filter(state="verifying_cutover", previous_deployment=locked).exists():
            raise Conflict("The previous Champion is retained for rollback.")
        needs_stop = (
            locked.status in STOP_CLAIMABLE
            or project.active_deployment_id == locked.pk
            or locked.stopped_at is None
            or (locked.backend == "argo" and locked.argo_stop_confirmed_at is None)
        )
        if locked.status in STOP_CLAIMABLE:
            locked.status = "stopped"
            locked.save(update_fields=["status", "updated_at"])
        Endpoint.objects.filter(deployment=locked).update(
            health_status="unknown", last_checked_at=None, health_check_token=None, health_check_lease_until=None
        )
        if project.active_deployment_id == locked.pk:
            project.active_deployment = None
            project.save(update_fields=["active_deployment", "updated_at"])
            _sync_ct_champion(project)
        version_id = str(locked.version.public_id)
        public_id = str(locked.public_id)
        backend_name = locked.backend

    if needs_stop:
        result = deployment_backend(backend_name).stop(locked)
        if backend_name == "argo" and (not isinstance(result, dict) or not result.get("confirmed")):
            stop_deployment.delay(public_id)
            raise Conflict("Deployment is still stopping; retry delete once stopped.")

    invalidate_model_server_cache(version_id)
    with transaction.atomic():
        Deployment.objects.filter(pk=locked.pk).delete()


def endpoint_logs(endpoint):
    output = deployment_backend(endpoint.deployment.backend).logs(endpoint.deployment)
    return "\n".join(runtime_line(line) for line in output.splitlines())

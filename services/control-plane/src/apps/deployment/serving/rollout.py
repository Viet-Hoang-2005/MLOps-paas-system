from django.db import transaction
from rest_framework.exceptions import ValidationError

from apps.deployment.models import Deployment
from apps.deployment.serving.rollout_tasks import claim_deployment_stop, execute_deployment
from common.api.exceptions import Conflict
from common.telemetry.logging import runtime_line
from infrastructure.execution import deployment_backend


def request_deployment(build, backend, *, staging=False):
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
            version=build.version, build=build, backend=backend, status="pending", is_staging=staging,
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


def endpoint_logs(endpoint):
    output = deployment_backend(endpoint.deployment.backend).logs(endpoint.deployment)
    return "\n".join(runtime_line(line) for line in output.splitlines())

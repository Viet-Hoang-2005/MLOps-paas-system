from django.conf import settings
from django.db import transaction
from rest_framework import generics, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.deployment.execution.logs import deployment_logs
from apps.deployment.models import Deployment
from apps.deployment.serving.rollout import delete_deployment, request_deployment, request_stop
from apps.deployment.serving.selectors import deployment_for_user, deployments_for_user
from apps.deployment.serving.serializers import DeploymentSerializer
from common.api.exceptions import Conflict
from common.display_names import (
    DisplayNameMetadataSerializer,
    filter_by_display_name_or_id,
    order_by_display_name,
)
from infrastructure.telemetry.runtime_logs import runtime_log_page


class DeploymentListCreateEndpoint(generics.ListCreateAPIView):
    serializer_class = DeploymentSerializer

    def get_queryset(self):
        queryset = deployments_for_user(self.request.user)
        project_id = self.request.query_params.get("project_id")
        if project_id:
            queryset = queryset.filter(version__project__public_id=project_id)
        version_id = self.request.query_params.get("version_id")
        if version_id:
            queryset = queryset.filter(version__public_id=version_id)
        queryset = filter_by_display_name_or_id(
            queryset, self.request.query_params.get("search"), "deploy"
        )
        ordering = self.request.query_params.get("ordering")
        if ordering in ("display_name", "-display_name"):
            queryset = order_by_display_name(
                queryset, "deploy", descending=ordering.startswith("-")
            )
        return queryset

    def perform_create(self, serializer):
        build = serializer.validated_data["build"]
        display_name = serializer.validated_data.get("display_name", "")
        serializer.instance = request_deployment(
            build, settings.DEPLOYMENT_BACKEND, display_name=display_name
        )


class DeploymentDetailEndpoint(generics.RetrieveDestroyAPIView):
    serializer_class = DeploymentSerializer
    lookup_field = "public_id"
    lookup_url_kwarg = "deployment_id"

    def get_queryset(self):
        return deployments_for_user(self.request.user)

    def perform_destroy(self, instance):
        delete_deployment(instance)


class DeploymentMetadataEndpoint(APIView):
    def patch(self, request, deployment_id):
        serializer = DisplayNameMetadataSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            deployment = deployment_for_user(request.user, deployment_id)
            locked = (
                Deployment.objects.select_for_update()
                .select_related("version__project", "build")
                .get(pk=deployment.pk)
            )
            if locked.version.project.deletion_state != "active" or locked.version.deletion_requested:
                raise Conflict("This deployment cannot be renamed while its project or version is being deleted.")
            locked.display_name = serializer.validated_data["display_name"]
            locked.save(update_fields=["display_name"])
        return Response(DeploymentSerializer(locked).data)


class DeploymentStopEndpoint(APIView):
    def post(self, request, deployment_id):
        deployment = request_stop(deployment_for_user(request.user, deployment_id))
        return Response(DeploymentSerializer(deployment).data, status=status.HTTP_202_ACCEPTED)


class DeploymentLogsEndpoint(APIView):
    def get(self, request, deployment_id):
        deployment = deployment_for_user(request.user, deployment_id)
        page = runtime_log_page(request, deployment, "deployment", deployment_logs)
        return Response(
            {
                "deployment_id": str(deployment.public_id),
                **page,
                "status": deployment.status,
                "error_message": deployment.error_message,
            }
        )


class DeploymentRuntimeLogsEndpoint(APIView):
    def get(self, request, deployment_id):
        from apps.deployment.serving.runtime_logs import docker_runtime_page
        from infrastructure.telemetry.runtime_logs import uses_loki

        deployment = deployment_for_user(request.user, deployment_id)
        if uses_loki(deployment.backend):
            page = runtime_log_page(request, deployment, "deployment_runtime", lambda *_: ([], 0))
        elif deployment.backend == "docker":
            page = docker_runtime_page(request, deployment)
        else:
            page = {"logs": [], "next_offset": 0, "log_error": "unavailable"}
        return Response({"deployment_id": str(deployment.public_id), **page, "status": deployment.status})

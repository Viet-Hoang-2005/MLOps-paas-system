from rest_framework import serializers

from apps.deployment.models import Build, Deployment
from common.display_names import (
    DisplayNameField,
    DisplayNameSerializerMixin,
    effective_display_name,
)


class DeploymentSerializer(DisplayNameSerializerMixin, serializers.ModelSerializer):
    display_name_prefix = "deploy"
    id = serializers.UUIDField(source="public_id", read_only=True)
    display_name = DisplayNameField(allow_empty_as_default=True)
    version_id = serializers.UUIDField(source="version.public_id", read_only=True)
    build = serializers.SlugRelatedField(slug_field="public_id", queryset=Build.objects.none(), write_only=True)
    build_id = serializers.UUIDField(source="build.public_id", read_only=True)
    build_display_name = serializers.SerializerMethodField()

    class Meta:
        model = Deployment
        fields = (
            "id",
            "display_name",
            "version_id",
            "build",
            "build_id",
            "build_display_name",
            "backend",
            "status",
            "is_staging",
            "celery_task_id",
            "external_deployment_id",
            "error_message",
            "deployed_at",
            "stopped_at",
            "created_at",
            "updated_at",
        )
        read_only_fields = (
            "version_id",
            "backend",
            "status",
            "is_staging",
            "celery_task_id",
            "external_deployment_id",
            "error_message",
            "deployed_at",
            "stopped_at",
            "created_at",
            "updated_at",
        )

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get("request")
        if request and request.user.is_authenticated:
            self.fields["build"].queryset = Build.objects.filter(
                project__owner=request.user, status="ready", version__isnull=False
            )

    @staticmethod
    def get_build_display_name(instance):
        if instance.build_id and instance.build:
            return effective_display_name(
                instance.build.display_name,
                instance.build.public_id,
                "build",
            )
        return None

from django.contrib.auth import get_user_model
from rest_framework import serializers


class UserSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    can_run_resilience = serializers.SerializerMethodField()
    can_view_resilience = serializers.SerializerMethodField()

    class Meta:
        model = get_user_model()
        fields = (
            "id",
            "email",
            "tenant_id",
            "full_name",
            "description",
            "pronouns",
            "company",
            "avatar",
            "field_of_work",
            "country",
            "project_emails_enabled",
            "auth_provider",
            "date_joined",
            "is_staff",
            "can_run_resilience",
            "can_view_resilience",
        )
        read_only_fields = (
            "email",
            "tenant_id",
            "auth_provider",
            "date_joined",
            "avatar",
            "is_staff",
            "can_run_resilience",
            "can_view_resilience",
        )

    def get_can_run_resilience(self, obj):
        return bool(obj.is_superuser or obj.has_perm("experiments.run_resilience"))

    def get_can_view_resilience(self, obj):
        return bool(
            obj.is_staff
            or obj.has_perm("experiments.view_resiliencerun")
            or obj.has_perm("experiments.view_benchmarkreport")
        )

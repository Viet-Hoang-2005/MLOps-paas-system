"""Staff-only Web Admin REST API for Plans/Quotas, Accounts/Permissions, Retention, and Audit Log."""

from rest_framework import serializers
from rest_framework.permissions import IsAdminUser, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.ctconfig.revisions import RevisionError

from . import admin_service


class AdminEndpoint(APIView):
    permission_classes = (IsAuthenticated, IsAdminUser)

    def handle_exception(self, exc):
        if isinstance(exc, RevisionError):
            return Response({"code": exc.code, "message": exc.message, "errors": []}, status=exc.status)
        return super().handle_exception(exc)


class PlanCreateSerializer(serializers.Serializer):
    name = serializers.SlugField(max_length=64)
    live_ct_enabled = serializers.BooleanField(required=False)
    candidate_enabled = serializers.BooleanField(required=False)
    replay_enabled = serializers.BooleanField(default=True)
    max_windows = serializers.IntegerField(min_value=1, max_value=10000, required=False, allow_null=True)
    max_predictions = serializers.IntegerField(min_value=1, max_value=100000000, required=False, allow_null=True)
    max_candidate_vcpu_seconds = serializers.IntegerField(
        min_value=0, max_value=1000000000, required=False, allow_null=True
    )
    max_matrix_cells = serializers.IntegerField(min_value=1, max_value=200, required=False, allow_null=True)


class PlanUpdateSerializer(serializers.Serializer):
    live_ct_enabled = serializers.BooleanField(required=False)
    candidate_enabled = serializers.BooleanField(required=False)
    replay_enabled = serializers.BooleanField(required=False)
    max_windows = serializers.IntegerField(min_value=1, max_value=10000, required=False, allow_null=True)
    max_predictions = serializers.IntegerField(min_value=1, max_value=100000000, required=False, allow_null=True)
    max_candidate_vcpu_seconds = serializers.IntegerField(
        min_value=0, max_value=1000000000, required=False, allow_null=True
    )
    max_matrix_cells = serializers.IntegerField(min_value=1, max_value=200, required=False, allow_null=True)


class PlanListCreateEndpoint(AdminEndpoint):
    def get(self, request):
        return Response(admin_service.list_plans())

    def post(self, request):
        body = PlanCreateSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        return Response(admin_service.create_plan(request.user, body.validated_data), status=201)


class PlanDetailEndpoint(AdminEndpoint):
    def patch(self, request, plan_id):
        body = PlanUpdateSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        return Response(admin_service.update_plan(request.user, plan_id, body.validated_data))


class AccountListEndpoint(AdminEndpoint):
    def get(self, request):
        query = (request.query_params.get("q") or "").strip() or None
        return Response(admin_service.list_accounts(query=query))


class AccountPlanEndpoint(AdminEndpoint):
    class Body(serializers.Serializer):
        plan_id = serializers.IntegerField(min_value=1, allow_null=True)

    def patch(self, request, account_id):
        body = self.Body(data=request.data)
        body.is_valid(raise_exception=True)
        return Response(admin_service.assign_plan(request.user, account_id, body.validated_data["plan_id"]))


class AccountPermissionsEndpoint(AdminEndpoint):
    class Body(serializers.Serializer):
        self_service = serializers.BooleanField(required=False)
        auto_cutover = serializers.BooleanField(required=False)
        control_replay = serializers.BooleanField(required=False)
        view_benchmarks = serializers.BooleanField(required=False)
        view_resilience = serializers.BooleanField(required=False)
        run_resilience = serializers.BooleanField(required=False)

    def patch(self, request, account_id):
        body = self.Body(data=request.data)
        body.is_valid(raise_exception=True)
        return Response(admin_service.update_account_permissions(request.user, account_id, body.validated_data))


class RetentionPolicyEndpoint(AdminEndpoint):
    class Body(serializers.Serializer):
        replay_session_retention_days = serializers.IntegerField(min_value=1, max_value=3650, required=False)
        matrix_retention_days = serializers.IntegerField(min_value=1, max_value=3650, required=False)
        abandoned_upload_retention_hours = serializers.IntegerField(min_value=1, max_value=720, required=False)
        audit_log_retention_days = serializers.IntegerField(min_value=7, max_value=3650, required=False)

    def get(self, request):
        return Response(admin_service.render_retention_policy(admin_service.get_retention_policy()))

    def patch(self, request):
        body = self.Body(data=request.data)
        body.is_valid(raise_exception=True)
        return Response(admin_service.update_retention_policy(request.user, body.validated_data))


class RetentionCleanupEndpoint(AdminEndpoint):
    class Body(serializers.Serializer):
        dry_run = serializers.BooleanField(default=True)

    def post(self, request):
        body = self.Body(data=request.data)
        body.is_valid(raise_exception=True)
        return Response(admin_service.run_retention_cleanup(request.user, dry_run=body.validated_data["dry_run"]))


class AuditLogEndpoint(AdminEndpoint):
    def get(self, request):
        page = request.query_params.get("page") or 1
        page_size = request.query_params.get("page_size") or 25
        try:
            page = int(page)
            page_size = int(page_size)
        except ValueError:
            page, page_size = 1, 25
        return Response(
            admin_service.list_audit_logs(
                action=(request.query_params.get("action") or "").strip() or None,
                target_type=(request.query_params.get("target_type") or "").strip() or None,
                actor=(request.query_params.get("actor") or "").strip() or None,
                page=page,
                page_size=page_size,
            )
        )

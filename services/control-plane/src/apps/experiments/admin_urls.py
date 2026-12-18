from django.urls import path

from . import admin_api

urlpatterns = [
    path("plans/", admin_api.PlanListCreateEndpoint.as_view()),
    path("plans/<int:plan_id>/", admin_api.PlanDetailEndpoint.as_view()),
    path("accounts/", admin_api.AccountListEndpoint.as_view()),
    path("accounts/<uuid:account_id>/plan/", admin_api.AccountPlanEndpoint.as_view()),
    path("accounts/<uuid:account_id>/permissions/", admin_api.AccountPermissionsEndpoint.as_view()),
    path("retention/", admin_api.RetentionPolicyEndpoint.as_view()),
    path("retention/cleanup/", admin_api.RetentionCleanupEndpoint.as_view()),
    path("audit-logs/", admin_api.AuditLogEndpoint.as_view()),
]

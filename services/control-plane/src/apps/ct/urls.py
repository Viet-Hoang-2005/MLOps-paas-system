from django.urls import include, path

from apps.ct import api, configuration, overview

urlpatterns = [
    path("", api.CtResetEndpoint.as_view()),
    path("configuration/", configuration.ConfigurationEndpoint.as_view()),
    path("configuration/access/", configuration.ConfigurationAccessEndpoint.as_view()),
    path("configurations/", include("apps.ctconfig.urls")),
    path("overview/", overview.OverviewEndpoint.as_view()),
    path("label-budgets/", overview.LabelBudgetsEndpoint.as_view()),
    path("quality-history/", api.QualityHistoryEndpoint.as_view()),
    path("evidence-windows/", api.EvidenceListEndpoint.as_view()),
    path("evidence-windows/<uuid:window_id>/", api.EvidenceDetailEndpoint.as_view()),
    path("evidence-windows/<uuid:window_id>/label-requests/", api.LabelRequestCreateEndpoint.as_view()),
    path("label-requests/", api.LabelRequestListEndpoint.as_view()),
    path("labeling-inbox/", api.LabelingInboxEndpoint.as_view()),
    path("feedback/upload/", api.FeedbackUploadEndpoint.as_view()),
    path("maintenance-runs/", api.MaintenanceRunListEndpoint.as_view()),
    path("maintenance-runs/<uuid:run_id>/", api.MaintenanceRunDetailEndpoint.as_view()),
    path("maintenance-runs/<uuid:run_id>/metadata/", api.MaintenanceRunMetadataEndpoint.as_view()),
    path("maintenance-runs/<uuid:run_id>/approve/", api.MaintenanceRunDecisionEndpoint.as_view(), {"approved": True}),
    path("maintenance-runs/<uuid:run_id>/reject/", api.MaintenanceRunDecisionEndpoint.as_view(), {"approved": False}),
    path("maintenance-runs/<uuid:run_id>/rollback/", api.MaintenanceRunRollbackEndpoint.as_view()),
    path("label-requests/<uuid:request_id>/", api.LabelRequestDetailEndpoint.as_view()),
    path("label-requests/<uuid:request_id>/cancel/", api.LabelRequestCancelEndpoint.as_view()),
    path("label-requests/<uuid:request_id>/feedback/", api.OwnerFeedbackEndpoint.as_view()),
    path("label-requests/<uuid:request_id>/evaluator-token/", api.EvaluatorTokenEndpoint.as_view()),
]

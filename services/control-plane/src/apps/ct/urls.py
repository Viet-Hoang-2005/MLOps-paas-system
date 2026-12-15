from django.urls import include, path

from apps.ct import api, configuration, overview

urlpatterns = [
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
    path("maintenance-runs/", api.MaintenanceRunListEndpoint.as_view()),
    path("maintenance-runs/<uuid:run_id>/", api.MaintenanceRunDetailEndpoint.as_view()),
    path("label-requests/<uuid:request_id>/", api.LabelRequestDetailEndpoint.as_view()),
    path("label-requests/<uuid:request_id>/cancel/", api.LabelRequestCancelEndpoint.as_view()),
    path("label-requests/<uuid:request_id>/feedback/", api.OwnerFeedbackEndpoint.as_view()),
    path("label-requests/<uuid:request_id>/evaluator-token/", api.EvaluatorTokenEndpoint.as_view()),
]

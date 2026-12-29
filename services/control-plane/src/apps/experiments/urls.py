from django.urls import path

from . import api, replay_api
from .resilience_api import (
    ResilienceEndpoint,
    ResilienceExecutionActionEndpoint,
    ResilienceExecutionCreateEndpoint,
    ResilienceOperatorEndpoint,
)

urlpatterns = [
    path("resilience/", ResilienceEndpoint.as_view()),
    path("resilience/operator/", ResilienceOperatorEndpoint.as_view()),
    path("resilience/operator/executions/", ResilienceExecutionCreateEndpoint.as_view()),
    path("resilience/operator/executions/<uuid:execution_id>/<str:action>/", ResilienceExecutionActionEndpoint.as_view()),
    path("resilience/<uuid:run_id>/", ResilienceEndpoint.as_view()),
    path("replays/", replay_api.ReplayList.as_view()),
    path("replays/compare/", replay_api.ReplayCompare.as_view()),
    path("replays/<uuid:session_id>/", replay_api.ReplayDetail.as_view()),
    path("replays/<uuid:session_id>/metadata/", replay_api.ReplaySessionMetadataEndpoint.as_view()),
    path("replays/<uuid:session_id>/candidate/", replay_api.CandidateEndpoint.as_view()),
    path("replays/<uuid:session_id>/approve/", replay_api.CandidateDecision.as_view(), {"approved": True}),
    path("replays/<uuid:session_id>/reject/", replay_api.CandidateDecision.as_view(), {"approved": False}),
    path("replays/<uuid:session_id>/rollback/", replay_api.CandidateRollback.as_view()),
    path("replays/<uuid:session_id>/report/", replay_api.ReplayReport.as_view()),
    path("replays/<uuid:session_id>/<str:action>/", replay_api.ReplayAction.as_view()),
    path("matrices/<uuid:matrix_id>/", replay_api.ReplayMatrixDetail.as_view()),
    path("matrices/<uuid:matrix_id>/metadata/", replay_api.ReplayMatrixMetadataEndpoint.as_view()),
    path("matrices/<uuid:matrix_id>/<str:action>/", replay_api.ReplayMatrixAction.as_view()),
    path("benchmarks/", api.BenchmarkListEndpoint.as_view()),
    path("benchmarks/<uuid:report_id>/results/", api.BenchmarkResultsEndpoint.as_view()),
    path("benchmarks/<uuid:report_id>/cells/<uuid:cell_id>/", api.BenchmarkCellEndpoint.as_view()),
]

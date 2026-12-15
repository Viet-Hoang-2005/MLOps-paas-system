from django.urls import path

from . import api, replay_api
from .resilience_api import ResilienceEndpoint

urlpatterns = [
    path("resilience/", ResilienceEndpoint.as_view()),
    path("resilience/<uuid:run_id>/", ResilienceEndpoint.as_view()),
    path("replays/", replay_api.ReplayList.as_view()),
    path("replays/<uuid:session_id>/", replay_api.ReplayDetail.as_view()),
    path("replays/<uuid:session_id>/<str:action>/", replay_api.ReplayAction.as_view()),
    path("benchmarks/", api.BenchmarkListEndpoint.as_view()),
    path("benchmarks/<uuid:report_id>/results/", api.BenchmarkResultsEndpoint.as_view()),
    path("benchmarks/<uuid:report_id>/cells/<uuid:cell_id>/", api.BenchmarkCellEndpoint.as_view()),
]

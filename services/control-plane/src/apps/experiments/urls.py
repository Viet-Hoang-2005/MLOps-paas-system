from django.urls import path

from . import api, replay_api

urlpatterns = [
    path("replays/", replay_api.ReplayList.as_view()),
    path("replays/<uuid:session_id>/", replay_api.ReplayDetail.as_view()),
    path("replays/<uuid:session_id>/<str:action>/", replay_api.ReplayAction.as_view()),
    path("benchmarks/", api.BenchmarkListEndpoint.as_view()),
    path("benchmarks/<uuid:report_id>/results/", api.BenchmarkResultsEndpoint.as_view()),
    path("benchmarks/<uuid:report_id>/cells/<uuid:cell_id>/", api.BenchmarkCellEndpoint.as_view()),
]

from django.urls import path

from . import api

urlpatterns = [
    path("benchmarks/", api.BenchmarkListEndpoint.as_view()),
    path("benchmarks/<uuid:report_id>/results/", api.BenchmarkResultsEndpoint.as_view()),
    path("benchmarks/<uuid:report_id>/cells/<uuid:cell_id>/", api.BenchmarkCellEndpoint.as_view()),
]

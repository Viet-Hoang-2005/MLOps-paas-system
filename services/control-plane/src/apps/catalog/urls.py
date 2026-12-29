from django.urls import include, path

from apps.catalog.datasets.api import DatasetEndpoint
from apps.catalog.preview.api import (
    PreviewAttributesEndpoint,
    ProjectCreateUploadUrlsEndpoint,
    ProjectPreviewEndpoint,
    ProjectPreviewReferenceDownloadEndpoint,
    ProjectPreviewUploadUrlsEndpoint,
)
from apps.catalog.projects.api import ModelProjectDetailEndpoint, ModelProjectListCreateEndpoint, ProjectBuildEndpoint
from apps.catalog.running.api import RunningAttributesEndpoint, RunningSourceEndpoint
from apps.experiments.replay_api import (
    ReplayMatrices,
    ReplayScenarioMetadataEndpoint,
    ReplayScenarios,
)
from apps.observability.runtime.api import ProductionDataEndpoint, RuntimeMetricsEndpoint
from apps.registry.versions.api import ProjectVersionListEndpoint

urlpatterns = [
    path("<uuid:project_id>/datasets/", DatasetEndpoint.as_view(action="list"), name="dataset-list"),
    path("<uuid:project_id>/datasets/schema/<uuid:version_id>/",
         DatasetEndpoint.as_view(action="schema"), name="dataset-schema"),
    path("<uuid:project_id>/datasets/uploads/", DatasetEndpoint.as_view(action="create"), name="dataset-upload"),
    path("<uuid:project_id>/datasets/<uuid:dataset_id>/", DatasetEndpoint.as_view(action="detail"), name="dataset-detail"),
    path("<uuid:project_id>/datasets/<uuid:dataset_id>/metadata/", DatasetEndpoint.as_view(action="metadata"), name="dataset-metadata"),
    path("<uuid:project_id>/datasets/<uuid:dataset_id>/complete/", DatasetEndpoint.as_view(action="complete"),
         name="dataset-complete"),
    path("<uuid:project_id>/datasets/<uuid:dataset_id>/mapping/", DatasetEndpoint.as_view(action="mapping"),
         name="dataset-mapping"),
    path("<uuid:project_id>/datasets/<uuid:dataset_id>/retry/", DatasetEndpoint.as_view(action="retry"),
         name="dataset-retry"),
    path("<uuid:project_id>/datasets/<uuid:dataset_id>/errors/", DatasetEndpoint.as_view(action="errors"),
         name="dataset-errors"),
    path("<uuid:project_id>/ct/", include("apps.ct.urls")),
    path("<uuid:project_id>/replay/scenarios/", ReplayScenarios.as_view()),
    path("<uuid:project_id>/replay/scenarios/preview/", ReplayScenarios.as_view(), {"preview": True}),
    path("<uuid:project_id>/replay/scenarios/<uuid:scenario_id>/metadata/", ReplayScenarioMetadataEndpoint.as_view()),
    path("<uuid:project_id>/replay/matrices/", ReplayMatrices.as_view()),
    path("<uuid:project_id>/replay/matrices/preview/", ReplayMatrices.as_view(), {"preview": True}),
    path("", ModelProjectListCreateEndpoint.as_view(), name="model-list"),
    path("preview/upload-urls/", ProjectCreateUploadUrlsEndpoint.as_view(), name="project-create-upload-urls"),
    path("<uuid:project_id>/", ModelProjectDetailEndpoint.as_view(), name="model-detail"),
    path("<uuid:project_id>/preview/", ProjectPreviewEndpoint.as_view(), name="project-preview"),
    path(
        "<uuid:project_id>/preview/reference-data/download/",
        ProjectPreviewReferenceDownloadEndpoint.as_view(),
        name="project-preview-reference-download",
    ),
    path(
        "<uuid:project_id>/preview/attributes/", PreviewAttributesEndpoint.as_view(), name="project-preview-attributes"
    ),
    path(
        "<uuid:project_id>/preview/upload-urls/",
        ProjectPreviewUploadUrlsEndpoint.as_view(),
        name="project-preview-upload-urls",
    ),
    path("<uuid:project_id>/running/source/", RunningSourceEndpoint.as_view(), name="project-running-source"),
    path(
        "<uuid:project_id>/running/attributes/", RunningAttributesEndpoint.as_view(), name="project-running-attributes"
    ),
    path("<uuid:project_id>/builds/", ProjectBuildEndpoint.as_view(), name="project-builds"),
    path("<uuid:project_id>/versions/", ProjectVersionListEndpoint.as_view(), name="project-versions"),
    path("<uuid:project_id>/production-data/", ProductionDataEndpoint.as_view(), name="model-production-data"),
    path("<uuid:project_id>/runtime-metrics/", RuntimeMetricsEndpoint.as_view(), name="runtime-metrics"),
]

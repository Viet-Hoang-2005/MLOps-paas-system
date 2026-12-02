from types import SimpleNamespace
from unittest.mock import Mock

import docker.errors
import pytest
from django.contrib.auth import get_user_model

from apps.catalog.models import ModelProject
from apps.deployment.models import Build, Deployment
from apps.registry.models import ModelVersion
from infrastructure.execution.serving import ArgoDeploymentBackend, DockerDeploymentBackend


class HealthyHttpClient:
    def __init__(self, version):
        self.version = version

    def request(self, method, url):
        assert method == "GET"
        assert url.endswith(":5001/health")
        return SimpleNamespace(
            json=lambda: {
                "status": "healthy",
                "model_loaded": True,
                "project_id": str(self.version.project.public_id),
                "model_version_id": str(self.version.public_id),
            }
        )


class RecordingDockerClient:
    def __init__(self):
        self.kwargs = None
        self.client = Mock()
        self.client.containers.get.side_effect = docker.errors.NotFound("absent")

    def run(self, **kwargs):
        self.kwargs = kwargs
        return SimpleNamespace(id="runtime-container-id", attrs={"State": {"Status": "running"}}, reload=lambda: None)


@pytest.mark.django_db
def test_local_deployment_uses_embedded_model_artifact_without_waiting(monkeypatch, settings):
    monkeypatch.setenv("LOG_SUMMARY_INTERVAL_SECONDS", "15")
    monkeypatch.setenv("LOG_FORMAT", "console")
    settings.MODEL_SERVER_PUBLIC_URL = "http://localhost:5002"
    owner = get_user_model().objects.create_user("runtime-owner@example.com", "password123")
    project = ModelProject.objects.create(owner=owner, name="runtime model")
    version = ModelVersion.objects.create(project=project, version="1", flavor="xgboost")
    build = Build.objects.create(
        project=project,
        version=version,
        flavor="xgboost",
        status="ready",
        image_uri=f"image-{project.public_id}:v1",
        image_digest="sha256:local-image-id",
    )
    deployment = Deployment.objects.create(version=version, build=build, status="deploying")
    docker = RecordingDockerClient()

    endpoint = DockerDeploymentBackend(docker_client=docker, http=HealthyHttpClient(version)).deploy(deployment)

    assert docker.kwargs["environment"] == {
        "LOG_FORMAT": "console",
        "PROJECT_ID": str(project.public_id),
        "MODEL_VERSION_ID": str(version.public_id),
        "MODEL_VERSION": "1",
        "TENANT_ID": owner.tenant_id,
        "LOG_SUMMARY_INTERVAL_SECONDS": "15",
    }
    assert docker.kwargs["image"] == "sha256:local-image-id"
    assert endpoint.internal_url == f"http://deploy-{deployment.public_id}:5001"
    assert endpoint.public_url == f"http://localhost:5002/model-versions/{version.public_id}"
    assert endpoint.health_status == "unknown"
    assert deployment.execution_deadline_at is not None


@pytest.mark.django_db
@pytest.mark.parametrize(
    ("metrics", "expected"),
    [
        ({"best_threshold": 0.8900123456789}, "0.8900123456789"),
        ({"validation_metrics": {"best_threshold": 0}}, "0"),
        ({"decision_threshold": True, "best_threshold": 1}, "1"),
        ({"best_threshold": -1, "threshold": "0.89"}, None),
        ({}, None),
    ],
)
def test_deployment_backends_use_the_same_version_threshold(metrics, expected):
    owner = get_user_model().objects.create_user("runtime-threshold@example.com")
    project = ModelProject.objects.create(owner=owner, name="BAF runtime")
    version = ModelVersion.objects.create(project=project, version="1", flavor="pytorch", metrics_summary=metrics)
    build = Build.objects.create(
        project=project, version=version, flavor="pytorch", status="ready", image_uri="registry.test/model:v1"
    )
    docker = RecordingDockerClient()
    argo = Mock()

    DockerDeploymentBackend(docker_client=docker).deploy(
        Deployment.objects.create(version=version, build=build, backend="docker")
    )
    ArgoDeploymentBackend(client=argo, storage=Mock()).deploy(
        Deployment.objects.create(version=version, build=build, backend="argo")
    )

    docker_env = docker.kwargs["environment"]
    argo_payload = argo.trigger.call_args.args[1]
    assert docker_env.get("DECISION_THRESHOLD") == argo_payload.get("decision_threshold") == expected
    if expected is None:
        assert "DECISION_THRESHOLD" not in docker_env
        assert "decision_threshold" not in argo_payload


def test_health_requires_healthy_payload_status():
    class UnhealthyHttpClient:
        @staticmethod
        def request(_method, _url):
            return SimpleNamespace(json=lambda: {"status": "unhealthy", "model_loaded": True})

    endpoint = SimpleNamespace(internal_url="http://worker:5001")
    deployment = SimpleNamespace(
        endpoint=endpoint,
        version=SimpleNamespace(flavor="xgboost", public_id="v", project=SimpleNamespace(public_id="p")),
    )

    healthy, payload = DockerDeploymentBackend(
        docker_client=SimpleNamespace(),
        http=UnhealthyHttpClient(),
    ).health(deployment)

    assert healthy is False
    assert payload["status"] == "unhealthy"

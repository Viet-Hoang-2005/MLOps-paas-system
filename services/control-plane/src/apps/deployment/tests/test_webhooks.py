from types import SimpleNamespace

import pytest
from django.contrib.auth import get_user_model
from django.test import override_settings
from rest_framework.test import APIClient

from apps.catalog.models import ModelProject
from apps.deployment.builds import submission as build_service
from apps.deployment.models import Build, Deployment
from apps.deployment.serving import rollout as deployment_service
from apps.registry.models import ModelVersion
from infrastructure.execution import factory
from infrastructure.execution.serving import ArgoDeploymentBackend


@pytest.mark.django_db
@override_settings(CONTROL_PLANE_WEBHOOK_SECRET="test-webhook-secret")
def test_build_webhook_is_idempotent(monkeypatch):
    user = get_user_model().objects.create_user("owner@example.com", "password123")
    project = ModelProject.objects.create(owner=user, name="project")
    build = Build.objects.create(
        project=project, flavor="sklearn", status="building", package_uri="s3://bucket/build/package.zip"
    )
    registry = SimpleNamespace(promote=lambda **_kwargs: (f"image-{project.public_id}:v1", "sha256:local-image-id"))
    monkeypatch.setattr("apps.registry.versions.registration.image_registry_for", lambda _build: registry)
    client = APIClient()
    headers = {"HTTP_X_CONTROL_PLANE_SECRET": "test-webhook-secret"}
    url = f"/internal/webhooks/builds/{build.public_id}/"

    first = client.post(
        url,
        {
            "status": "success",
            "image_digest": "sha256:" + "a" * 64,
            "image_uri": f"image-{project.public_id}:build-{build.public_id}",
            "package_manifest": {"format": "mlflow"},
        },
        format="json",
        **headers,
    )
    second = client.post(url, {"status": "error"}, format="json", **headers)
    build.refresh_from_db()

    assert first.status_code == 200
    assert second.data["duplicate"] is True
    assert build.status == "ready"
    assert build.version_id is None
    assert not ModelVersion.objects.filter(project=project).exists()
    assert build.image_uri == f"image-{build.project.public_id}:build-{build.public_id}"
    assert build.image_digest == "sha256:" + "a" * 64


@pytest.mark.django_db
def test_internal_webhook_rejects_integer_identifier():
    response = APIClient().post("/internal/webhooks/builds/1/", {}, format="json")
    assert response.status_code == 404


@pytest.mark.django_db
def test_build_cancel_is_tenant_scoped(django_capture_on_commit_callbacks, monkeypatch):
    owner = get_user_model().objects.create_user("owner-cancel@example.com", "password123")
    other = get_user_model().objects.create_user("other@example.com", "password123")
    project = ModelProject.objects.create(owner=owner, name="cancel project")
    version = ModelVersion.objects.create(project=project, version="1")
    build = Build.objects.create(project=project, version=version, flavor="sklearn", status="building")
    enqueued = []
    monkeypatch.setattr(build_service.cancel_build, "delay", lambda build_id: enqueued.append(build_id))
    client = APIClient()
    client.force_authenticate(other)

    denied = client.post(f"/api/builds/{build.public_id}/cancel/")
    assert denied.status_code == 404

    client.force_authenticate(owner)
    with django_capture_on_commit_callbacks(execute=True):
        accepted = client.post(f"/api/builds/{build.public_id}/cancel/")

    assert enqueued == [str(build.public_id)]
    build.refresh_from_db()

    assert accepted.status_code == 202
    assert build.status == "cancelled"


@pytest.mark.django_db
def test_deployment_accepts_only_ready_registered_build(django_capture_on_commit_callbacks, monkeypatch):
    owner = get_user_model().objects.create_user("deploy-build-owner@example.com", "password123")
    project = ModelProject.objects.create(owner=owner, name="deploy build")
    version = ModelVersion.objects.create(project=project, version="1")
    build = Build.objects.create(project=project, version=version, flavor="sklearn", status="ready")
    enqueued = []

    def enqueue(deployment_id):
        enqueued.append(deployment_id)
        return SimpleNamespace(id="test-task")

    monkeypatch.setattr(deployment_service.execute_deployment, "delay", enqueue)
    client = APIClient()
    client.force_authenticate(owner)
    with django_capture_on_commit_callbacks(execute=True):
        deployed = client.post("/api/deployments/", {"build": str(build.public_id)}, format="json")

    assert deployed.status_code == 201
    assert enqueued == [str(deployed.data["id"])]

    pending = Build.objects.create(project=project, flavor="sklearn", status="building")
    rejected = client.post("/api/deployments/", {"build": str(pending.public_id)}, format="json")
    assert rejected.status_code == 400


@override_settings(BUILD_BACKEND="docker", DEPLOYMENT_BACKEND="argo")
def test_deployment_backend_uses_its_own_setting(monkeypatch):
    created = []

    def create_argo_backend():
        created.append("argo")
        return object()

    monkeypatch.setattr(factory, "ArgoDeploymentBackend", create_argo_backend)
    factory.deployment_backend()
    assert created == ["argo"]


@override_settings(BUILD_BACKEND="argo", DEPLOYMENT_BACKEND="docker")
def test_deployment_backend_does_not_follow_build_backend(monkeypatch):
    created = []

    def create_docker_backend():
        created.append("docker")
        return object()

    monkeypatch.setattr(factory, "DockerDeploymentBackend", create_docker_backend)
    factory.deployment_backend()
    assert created == ["docker"]


@pytest.mark.django_db
@override_settings(MODEL_RUNTIME_NAMESPACE="mlops-paas-serving")
def test_argo_deployment_persists_the_dedicated_runtime_namespace(settings):
    settings.MODEL_SERVER_PUBLIC_URL = "https://gateway.example"
    user = get_user_model().objects.create_user("runtime-owner@example.com", "password123")
    project = ModelProject.objects.create(owner=user, name="runtime project")
    version = ModelVersion.objects.create(project=project, version="1", flavor="sklearn")
    build = Build.objects.create(
        project=project,
        version=version,
        flavor="sklearn",
        backend="argo",
        image_uri=f"registry.example/user-images/image-{project.public_id}:build",
        image_digest="sha256:" + "a" * 64,
    )
    deployment = Deployment.objects.create(version=version, build=build, backend="argo")
    dispatched = []
    backend = ArgoDeploymentBackend(
        client=SimpleNamespace(trigger=lambda url, payload: dispatched.append((url, payload)))
    )

    endpoint = backend.deploy(deployment)

    assert endpoint.public_url == f"https://gateway.example/model-versions/{version.public_id}"
    assert endpoint.runtime_namespace == "mlops-paas-serving"
    assert (
        endpoint.internal_url == f"http://deploy-{deployment.public_id}-svc.mlops-paas-serving.svc.cluster.local:5001"
    )
    assert dispatched[0][1]["container_name"] == f"deploy-{deployment.public_id}"
    assert dispatched[0][1]["target_port"] == "5001"
    assert "model_uri" not in dispatched[0][1]


@pytest.mark.django_db
@override_settings(MODEL_RUNTIME_NAMESPACE="mlops-paas-serving")
def test_argo_deployment_uses_port_5002_for_deep_learning_flavor():
    user = get_user_model().objects.create_user("dl-owner@example.com", "password123")
    project = ModelProject.objects.create(owner=user, name="dl project")
    version = ModelVersion.objects.create(project=project, version="1", flavor="pytorch")
    build = Build.objects.create(
        project=project,
        version=version,
        flavor="pytorch",
        backend="argo",
        image_uri=f"registry.example/user-images/image-{project.public_id}:build",
        image_digest="sha256:" + "b" * 64,
    )
    deployment = Deployment.objects.create(version=version, build=build, backend="argo")
    dispatched = []
    backend = ArgoDeploymentBackend(
        client=SimpleNamespace(trigger=lambda url, payload: dispatched.append((url, payload)))
    )

    endpoint = backend.deploy(deployment)

    assert endpoint.runtime_namespace == "mlops-paas-serving"
    assert (
        endpoint.internal_url == f"http://deploy-{deployment.public_id}-svc.mlops-paas-serving.svc.cluster.local:5002"
    )
    assert dispatched[0][1]["model_type"] == "dl"
    assert dispatched[0][1]["target_port"] == "5002"

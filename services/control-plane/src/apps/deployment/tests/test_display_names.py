"""Display Name tests for Build and Deployment (Wave 3)."""

from __future__ import annotations

import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.catalog.models import ModelProject
from apps.deployment.models import Build, Deployment, Endpoint
from apps.registry.models import ModelVersion


@pytest.fixture
def deploy_fixture():
    User = get_user_model()
    user = User.objects.create_user(email="deploy-dn@example.com", password="Password123!")
    other = User.objects.create_user(email="deploy-other@example.com", password="Password123!")
    project = ModelProject.objects.create(owner=user, name="Demo Project")
    version = ModelVersion.objects.create(project=project, version="1", flavor="sklearn")
    build = Build.objects.create(
        project=project,
        version=version,
        flavor="sklearn",
        status="ready",
        image_uri="harbor.local/mlops/demo:v1",
        external_build_id="build-ext-1",
    )
    deployment = Deployment.objects.create(
        version=version,
        build=build,
        status="succeeded",
        external_deployment_id="dep-ext-1",
    )
    Endpoint.objects.create(
        deployment=deployment,
        public_url="http://localhost:8080/models/demo/predict",
    )
    project.active_deployment = deployment
    project.save(update_fields=["active_deployment"])

    client = APIClient()
    client.force_authenticate(user=user)
    other_client = APIClient()
    other_client.force_authenticate(user=other)
    return client, other_client, project, version, build, deployment


@pytest.mark.django_db
def test_build_and_deployment_rename_reset_and_invariants(deploy_fixture):
    client, other_client, project, version, build, deployment = deploy_fixture

    # Default names returned before rename
    b_get = client.get(f"/api/builds/{build.public_id}/")
    assert b_get.status_code == 200
    assert b_get.data["display_name"] == f"build-{build.public_id.hex[:8]}"
    assert b_get.data["is_default_name"] is True

    # Rename build -> preserves image_uri, external_build_id, status
    b_patch = client.patch(
        f"/api/builds/{build.public_id}/metadata/",
        {"display_name": "PyTorch CPU Image"},
        format="json",
    )
    assert b_patch.status_code == 200
    assert b_patch.data["display_name"] == "PyTorch CPU Image"
    assert b_patch.data["is_default_name"] is False
    assert b_patch.data["image_uri"] == "harbor.local/mlops/demo:v1"
    assert b_patch.data["external_build_id"] == "build-ext-1"

    # Rename running deployment -> preserves external_deployment_id, status, and surfaces on Project Overview (DN-20)
    d_patch = client.patch(
        f"/api/deployments/{deployment.public_id}/metadata/",
        {"display_name": "Production Champion"},
        format="json",
    )
    assert d_patch.status_code == 200
    assert d_patch.data["display_name"] == "Production Champion"
    assert d_patch.data["build_display_name"] == "PyTorch CPU Image"
    assert d_patch.data["status"] == "succeeded"
    assert d_patch.data["external_deployment_id"] == "dep-ext-1"

    p_get = client.get(f"/api/projects/{project.public_id}/")
    assert p_get.status_code == 200
    assert p_get.data["active_endpoint"]["deployment_display_name"] == "Production Champion"

    # Search deployments by custom display name & UUID prefix
    search = client.get("/api/deployments/", {"search": "Champion"})
    assert search.status_code == 200
    assert [row["id"] for row in search.data["results"]] == [str(deployment.public_id)]

    # Tenant isolation -> 404
    assert (
        other_client.patch(
            f"/api/builds/{build.public_id}/metadata/",
            {"display_name": "Stolen"},
            format="json",
        ).status_code
        == 404
    )

    # Deleting build blocks rename with 409
    Build.objects.filter(pk=build.pk).update(deletion_state="deleting")
    assert (
        client.patch(
            f"/api/builds/{build.public_id}/metadata/",
            {"display_name": "Blocked"},
            format="json",
        ).status_code
        == 409
    )

    # Reset deployment to default name
    d_reset = client.patch(
        f"/api/deployments/{deployment.public_id}/metadata/",
        {"display_name": None},
        format="json",
    )
    assert d_reset.status_code == 200
    assert d_reset.data["display_name"] == f"deploy-{deployment.public_id.hex[:8]}"
    assert d_reset.data["is_default_name"] is True

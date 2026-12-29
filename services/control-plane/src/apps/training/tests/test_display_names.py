"""Display Name tests for TrainingWorkspace and TrainingJob (Wave 2)."""

from __future__ import annotations

import pytest
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APIClient

from apps.training.jobs.models import TrainingJob
from apps.training.workspace.models import TrainingWorkspace


@pytest.fixture
def auth_client():
    User = get_user_model()
    user = User.objects.create_user(email="train-dn@example.com", password="Password123!")
    client = APIClient()
    client.force_authenticate(user=user)
    return client, user


@pytest.mark.django_db
def test_workspace_default_name_rename_reset_and_revision_invariant(auth_client):
    client, _ = auth_client

    # Create without display_name -> deterministic default name
    res = client.post("/api/training-workspaces/", {}, format="json")
    assert res.status_code == 201
    ws_id = res.data["id"]
    initial_rev = res.data["revision"]
    assert res.data["display_name"] == f"workspace-{ws_id[:8]}"
    assert res.data["is_default_name"] is True

    # Rename via PATCH without revision -> succeeds and preserves revision (DN-19)
    res = client.patch(
        f"/api/training-workspaces/{ws_id}/",
        {"display_name": "  Không gian BAF-MLP  "},
        format="json",
    )
    assert res.status_code == 200
    assert res.data["display_name"] == "Không gian BAF-MLP"
    assert res.data["is_default_name"] is False
    assert res.data["revision"] == initial_rev

    # Blank string on PATCH -> 400
    bad = client.patch(f"/api/training-workspaces/{ws_id}/", {"display_name": "   "}, format="json")
    assert bad.status_code == 400

    # Reset via null -> default name restored
    reset = client.patch(f"/api/training-workspaces/{ws_id}/", {"display_name": None}, format="json")
    assert reset.status_code == 200
    assert reset.data["display_name"] == f"workspace-{ws_id[:8]}"
    assert reset.data["is_default_name"] is True
    assert reset.data["revision"] == initial_rev

    # Deleting workspace rejects rename with 409 (DN-09)
    TrainingWorkspace.objects.filter(public_id=ws_id).update(deletion_requested_at=timezone.now())
    conflict = client.patch(
        f"/api/training-workspaces/{ws_id}/", {"display_name": "Blocked"}, format="json"
    )
    assert conflict.status_code == 409


@pytest.mark.django_db
def test_training_job_duplicate_names_running_rename_search_and_tenant_isolation(auth_client):
    client, user = auth_client
    User = get_user_model()
    other = User.objects.create_user(email="other-dn@example.com", password="Password123!")
    other_client = APIClient()
    other_client.force_authenticate(user=other)

    ws = TrainingWorkspace.objects.create(owner=user, display_name="BAF Workspace")
    j1 = TrainingJob.objects.create(
        owner=user,
        workspace=ws,
        status="running",
        code_snapshot_uri="s3://b/code1.zip",
        data_snapshot_uri="",
        output_uri="s3://b/out1/",
    )
    j2 = TrainingJob.objects.create(
        owner=user,
        workspace=ws,
        status="completed",
        code_snapshot_uri="s3://b/code2.zip",
        data_snapshot_uri="",
        output_uri="s3://b/out2/",
    )

    # Rename both to the exact same duplicate name (including while running — DN-02, DN-07)
    r1 = client.patch(
        f"/api/training-jobs/{j1.public_id}/metadata/",
        {"display_name": "BAF-MLP Epoch 50"},
        format="json",
    )
    assert r1.status_code == 200
    assert r1.data["display_name"] == "BAF-MLP Epoch 50"
    assert r1.data["is_default_name"] is False
    assert r1.data["workspace_display_name"] == "BAF Workspace"
    assert r1.data["status"] == "running"

    r2 = client.patch(
        f"/api/training-jobs/{j2.public_id}/metadata/",
        {"display_name": "BAF-MLP Epoch 50"},
        format="json",
    )
    assert r2.status_code == 200

    # Tenant isolation: other user gets 404 (DN-10)
    forbidden = other_client.patch(
        f"/api/training-jobs/{j1.public_id}/metadata/",
        {"display_name": "Hijack"},
        format="json",
    )
    assert forbidden.status_code == 404

    # Search by duplicate name returns both jobs; search by UUID prefix returns only j1 (DN-11, DN-12)
    by_name = client.get("/api/training-jobs/", {"search": "Epoch 50"})
    assert by_name.status_code == 200
    assert len(by_name.data["results"]) == 2

    by_id = client.get("/api/training-jobs/", {"search": str(j1.public_id)[:8]})
    assert by_id.status_code == 200
    assert [row["id"] for row in by_id.data["results"]] == [str(j1.public_id)]

    # Reset j2 -> searchable by generated default name (DN-06, DN-13)
    res_reset = client.patch(
        f"/api/training-jobs/{j2.public_id}/metadata/",
        {"display_name": None},
        format="json",
    )
    assert res_reset.status_code == 200
    assert res_reset.data["display_name"] == f"training-{j2.public_id.hex[:8]}"
    assert res_reset.data["is_default_name"] is True

    by_default = client.get("/api/training-jobs/", {"search": f"training-{j2.public_id.hex[:8]}"})
    assert [row["id"] for row in by_default.data["results"]] == [str(j2.public_id)]

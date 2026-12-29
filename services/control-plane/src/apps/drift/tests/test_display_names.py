from __future__ import annotations

import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.catalog.models import ModelProject
from apps.deployment.models import Build, Deployment
from apps.drift.models import DriftMonitor, DriftRun
from apps.registry.models import ModelArtifact, ModelVersion
from common.display_names import default_display_name

User = get_user_model()


def _create_running_version(owner, *, project_name="Diabetes"):
    project = ModelProject.objects.create(owner=owner, name=project_name)
    version = ModelVersion.objects.create(project=project, version="1", flavor="sklearn")
    build = Build.objects.create(
        project=project,
        version=version,
        flavor="sklearn",
        status="ready",
        registration_status="registered",
    )
    deployment = Deployment.objects.create(
        build=build,
        version=version,
        status="succeeded",
    )
    project.active_deployment = deployment
    project.save(update_fields=["active_deployment"])
    ModelArtifact.objects.create(
        version=version,
        kind="reference_data",
        name="reference.csv",
        uri=f"s3://bucket/{owner.tenant_id}/{project.public_id}/{version.public_id}/reference.csv",
        checksum="abc123",
        size_bytes=128,
        content_type="text/csv",
    )
    return project, version


@pytest.mark.django_db
def test_drift_monitor_and_run_display_names_lifecycle(monkeypatch):
    owner = User.objects.create_user(email="drift_dn_owner@example.com", password="pw")
    other = User.objects.create_user(email="drift_dn_other@example.com", password="pw")
    client = APIClient()
    client.force_authenticate(user=owner)
    other_client = APIClient()
    other_client.force_authenticate(user=other)

    project, version = _create_running_version(owner)

    # 1. Create monitor with optional display_name while preserving monitor type `name`
    resp = client.post(
        "/api/drift-monitors/",
        {
            "version": str(version.public_id),
            "name": "data_drift",
            "display_name": "  Giám sát Diabetes Q4  ",
            "trigger_threshold": 200,
        },
        format="json",
    )
    assert resp.status_code == 201, resp.data
    monitor_id = resp.data["id"]
    assert resp.data["name"] == "data_drift"
    assert resp.data["display_name"] == "Giám sát Diabetes Q4"
    assert resp.data["is_default_name"] is False
    assert resp.data["trigger_threshold"] == 200
    assert resp.data["reference_name"] == "reference.csv"

    # 2. Create second monitor without display_name -> deterministic fallback `monitor-<8hex>`
    resp2 = client.post(
        "/api/drift-monitors/",
        {
            "version": str(version.public_id),
            "name": "feature_drift",
            "trigger_threshold": 500,
        },
        format="json",
    )
    assert resp2.status_code == 201, resp2.data
    monitor2_id = resp2.data["id"]
    assert resp2.data["display_name"] == default_display_name(monitor2_id, "monitor")
    assert resp2.data["is_default_name"] is True

    # 3. Search & ordering on monitor list
    search_resp = client.get("/api/drift-monitors/", {"search": "Diabetes Q4"})
    assert search_resp.status_code == 200
    assert [row["id"] for row in search_resp.data["results"]] == [monitor_id]

    hex_resp = client.get("/api/drift-monitors/", {"search": monitor2_id[:8]})
    assert hex_resp.status_code == 200
    assert [row["id"] for row in hex_resp.data["results"]] == [monitor2_id]

    order_resp = client.get("/api/drift-monitors/", {"ordering": "display_name"})
    assert order_resp.status_code == 200
    assert len(order_resp.data["results"]) == 2

    # 4. PATCH monitor display_name preserves monitor type `name`, threshold, and reference_name
    monitor_obj = DriftMonitor.objects.get(public_id=monitor_id)
    monitor_obj.last_automatic_trigger_count = 42
    monitor_obj.save(update_fields=["last_automatic_trigger_count"])

    patch_resp = client.patch(
        f"/api/drift-monitors/{monitor_id}/",
        {"display_name": "Diabetes Production Drift"},
        format="json",
    )
    assert patch_resp.status_code == 200, patch_resp.data
    assert patch_resp.data["display_name"] == "Diabetes Production Drift"
    assert patch_resp.data["is_default_name"] is False
    assert patch_resp.data["name"] == "data_drift"
    assert patch_resp.data["trigger_threshold"] == 200
    assert patch_resp.data["reference_name"] == "reference.csv"
    monitor_obj.refresh_from_db()
    assert monitor_obj.last_automatic_trigger_count == 42

    # Blank string rejected with 400; null resets to default
    blank_resp = client.patch(
        f"/api/drift-monitors/{monitor_id}/",
        {"display_name": "   "},
        format="json",
    )
    assert blank_resp.status_code == 400

    reset_resp = client.patch(
        f"/api/drift-monitors/{monitor_id}/",
        {"display_name": None},
        format="json",
    )
    assert reset_resp.status_code == 200
    assert reset_resp.data["display_name"] == default_display_name(monitor_id, "monitor")
    assert reset_resp.data["is_default_name"] is True

    # 5. Trigger drift run (default name) and rename while running & completed
    monkeypatch.setattr("apps.drift.runs.lifecycle._enqueue", lambda run: None)
    run_resp = client.post(f"/api/drift-monitors/{monitor_id}/runs/", {}, format="json")
    assert run_resp.status_code == 202, run_resp.data
    run_id = run_resp.data["id"]
    assert run_resp.data["display_name"] == default_display_name(run_id, "drift")
    assert run_resp.data["is_default_name"] is True
    assert run_resp.data["monitor_display_name"] == default_display_name(monitor_id, "monitor")

    run_obj = DriftRun.objects.get(public_id=run_id)
    run_obj.status = "running"
    run_obj.save(update_fields=["status"])

    rename_running = client.patch(
        f"/api/drift-runs/{run_id}/metadata/",
        {"display_name": "Chạy kiểm tra đợt 1"},
        format="json",
    )
    assert rename_running.status_code == 200, rename_running.data
    assert rename_running.data["display_name"] == "Chạy kiểm tra đợt 1"
    assert rename_running.data["is_default_name"] is False
    assert rename_running.data["status"] == "running"

    # Cross-tenant isolation -> 404
    assert (
        other_client.patch(
            f"/api/drift-monitors/{monitor_id}/",
            {"display_name": "Hijack"},
            format="json",
        ).status_code
        == 404
    )
    assert (
        other_client.patch(
            f"/api/drift-runs/{run_id}/metadata/",
            {"display_name": "Hijack"},
            format="json",
        ).status_code
        == 404
    )

    # Reset drift run name to default
    reset_run = client.patch(
        f"/api/drift-runs/{run_id}/metadata/",
        {"display_name": None},
        format="json",
    )
    assert reset_run.status_code == 200
    assert reset_run.data["display_name"] == default_display_name(run_id, "drift")
    assert reset_run.data["is_default_name"] is True

    # Deleting monitor blocks rename with 409
    monitor_obj.deletion_requested = True
    monitor_obj.save(update_fields=["deletion_requested"])
    assert (
        client.patch(
            f"/api/drift-monitors/{monitor_id}/",
            {"display_name": "After Delete"},
            format="json",
        ).status_code
        == 409
    )
    assert (
        client.patch(
            f"/api/drift-runs/{run_id}/metadata/",
            {"display_name": "After Delete"},
            format="json",
        ).status_code
        == 409
    )

from __future__ import annotations

from datetime import timedelta

import pytest
from django.contrib.auth import get_user_model
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.catalog.models import ModelProject
from apps.ct.models import (
    DatasetSnapshot,
    EvidenceWindow,
    LabelBudget,
    MaintenanceDecision,
    MaintenancePolicy,
    MaintenanceRun,
)
from apps.deployment.models import Build, Deployment
from apps.registry.models import ModelVersion
from apps.training.jobs.models import TrainingJob
from apps.training.workspace.models import TrainingWorkspace
from common.display_names import default_display_name

User = get_user_model()


@pytest.mark.django_db
@override_settings(CT_ENABLED=True)
def test_maintenance_run_display_names_and_linked_resources():
    owner = User.objects.create_user(email="ct_dn_owner@example.com", password="pw")
    other = User.objects.create_user(email="ct_dn_other@example.com", password="pw")
    client = APIClient()
    client.force_authenticate(user=owner)
    other_client = APIClient()
    other_client.force_authenticate(user=other)

    project = ModelProject.objects.create(owner=owner, name="CT Run DN")
    version = ModelVersion.objects.create(project=project, version="1", flavor="sklearn")
    ws = TrainingWorkspace.objects.create(owner=owner, display_name="BAF Workspace")
    job = TrainingJob.objects.create(
        owner=owner,
        project=project,
        workspace=ws,
        display_name="Retrain Candidate Job",
        run_key="00000000-0000-0000-0000-000000000011",
    )
    build = Build.objects.create(
        project=project,
        version=version,
        display_name="Candidate Image v2",
        flavor="sklearn",
        status="ready",
    )
    dep = Deployment.objects.create(
        build=build,
        version=version,
        display_name="Candidate Staging Deploy",
        status="succeeded",
    )
    policy = MaintenancePolicy.objects.create(
        project=project, version=1, policy_kind="b4", config={}, checksum="f" * 64
    )
    now = timezone.now()
    budget = LabelBudget.objects.create(
        project=project, episode_key="live-ep-1", seed=1, deadline_at=now + timedelta(hours=1), total_quota=100
    )
    ref_snap = DatasetSnapshot.objects.create(
        project=project,
        role="reference",
        manifest_uri="s3://bucket/ref.csv",
        manifest_checksum="a" * 64,
        schema_checksum="b" * 64,
        row_count=100,
    )
    window = EvidenceWindow.objects.create(
        project=project,
        policy=policy,
        budget=budget,
        champion=version,
        reference_snapshot=ref_snap,
        ordinal=1,
        starts_at=now - timedelta(minutes=10),
        ends_at=now,
    )
    decision = MaintenanceDecision.objects.create(
        window=window,
        policy=policy,
        expected_champion=version,
        action="retrain",
        reason_code="error_above_threshold",
    )
    run = MaintenanceRun.objects.create(
        project=project,
        decision=decision,
        expected_champion=version,
        training_job=job,
        build=build,
        deployment=dep,
        state="running",
    )

    # Default name & linked display names
    detail = client.get(f"/api/projects/{project.public_id}/ct/maintenance-runs/{run.public_id}/")
    assert detail.status_code == 200, detail.data
    assert detail.data["display_name"] == default_display_name(run.public_id, "maintenance")
    assert detail.data["is_default_name"] is True
    assert detail.data["training_job_display_name"] == "Retrain Candidate Job"
    assert detail.data["build_display_name"] == "Candidate Image v2"
    assert detail.data["deployment_display_name"] == "Candidate Staging Deploy"

    # Rename while running
    patch_resp = client.patch(
        f"/api/projects/{project.public_id}/ct/maintenance-runs/{run.public_id}/metadata/",
        {"display_name": "Bảo trì sau Drift #1"},
        format="json",
    )
    assert patch_resp.status_code == 200, patch_resp.data
    assert patch_resp.data["display_name"] == "Bảo trì sau Drift #1"
    assert patch_resp.data["is_default_name"] is False
    assert patch_resp.data["state"] == "running"

    # Search by display_name
    search = client.get(
        f"/api/projects/{project.public_id}/ct/maintenance-runs/",
        {"search": "sau Drift #1", "ordering": "display_name"},
    )
    assert search.status_code == 200
    assert [row["id"] for row in search.data["results"]] == [run.public_id]

    # Reset to default
    reset = client.patch(
        f"/api/projects/{project.public_id}/ct/maintenance-runs/{run.public_id}/metadata/",
        {"display_name": None},
        format="json",
    )
    assert reset.status_code == 200
    assert reset.data["display_name"] == default_display_name(run.public_id, "maintenance")
    assert reset.data["is_default_name"] is True

    # Tenant isolation -> 404
    assert (
        other_client.patch(
            f"/api/projects/{project.public_id}/ct/maintenance-runs/{run.public_id}/metadata/",
            {"display_name": "Hijack"},
            format="json",
        ).status_code
        == 404
    )

    # Deleting project -> 409
    project.deletion_state = "deleting"
    project.save(update_fields=["deletion_state"])
    assert (
        client.patch(
            f"/api/projects/{project.public_id}/ct/maintenance-runs/{run.public_id}/metadata/",
            {"display_name": "After Delete"},
            format="json",
        ).status_code
        == 409
    )

from __future__ import annotations

import uuid
from datetime import timedelta

import pytest
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.catalog.models import ModelProject
from apps.ct.models import LabelBudget, MaintenancePolicy
from apps.experiments import scenarios
from apps.experiments.models import (
    ReplayMatrix,
    ReplayPlan,
    ReplayPlanAssignment,
    ReplayScenario,
    ReplaySession,
)
from common.display_names import default_display_name

User = get_user_model()


def _grant_replay(user):
    perms = Permission.objects.filter(
        codename__in=("use_self_service", "run_scoring", "add_dataset", "control_replay")
    )
    user.user_permissions.add(*perms)
    plan, _ = ReplayPlan.objects.get_or_create(
        name="test_exp_dn_plan",
        defaults={"replay_enabled": True, "live_ct_enabled": True, "candidate_enabled": True},
    )
    ReplayPlanAssignment.objects.update_or_create(account=user, defaults={"plan": plan})


@pytest.mark.django_db
@override_settings(CT_ENABLED=True, CT_SELF_SERVICE_ENABLED=True, SCORING_ENABLED=True)
def test_replay_scenario_session_and_matrix_display_names(monkeypatch):
    owner = User.objects.create_user(email="exp_dn_owner@example.com", password="pw")
    other = User.objects.create_user(email="exp_dn_other@example.com", password="pw")
    _grant_replay(owner)
    _grant_replay(other)

    client = APIClient()
    client.force_authenticate(user=owner)
    other_client = APIClient()
    other_client.force_authenticate(user=other)

    project = ModelProject.objects.create(owner=owner, name="Replay DN")
    manifest = {
        "document": {
            "kind": "replay.scenario",
            "title": "Sudden Drift S1",
            "execution_mode": "record_only",
            "bindings": {
                "policy_revision_id": str(uuid.uuid4()),
                "dataset_id": str(uuid.uuid4()),
                "champion_version_id": str(uuid.uuid4()),
            },
        },
        "pins": {},
        "total": 100,
        "window_size": 50,
        "total_windows": 2,
    }
    scenario = ReplayScenario.objects.create(
        project=project,
        display_name="Sudden Drift S1",
        checksum="1" * 64,
        manifest=manifest,
    )

    # 1. Rename ReplayScenario preserves manifest & checksum; dedup save preserves renamed display_name
    sc_patch = client.patch(
        f"/api/projects/{project.public_id}/replay/scenarios/{scenario.public_id}/metadata/",
        {"display_name": "Kịch bản Trôi Đột Ngột S1"},
        format="json",
    )
    assert sc_patch.status_code == 200, sc_patch.data
    assert sc_patch.data["display_name"] == "Kịch bản Trôi Đột Ngột S1"
    assert sc_patch.data["is_default_name"] is False
    assert sc_patch.data["checksum"] == "1" * 64
    assert sc_patch.data["document"]["title"] == "Sudden Drift S1"

    monkeypatch.setattr("apps.experiments.scenarios.checked_inputs", lambda p, m: (None, None, None))
    dedup_sc = scenarios.save(project, manifest, "1" * 64)
    assert dedup_sc.pk == scenario.pk
    assert dedup_sc.display_name == "Kịch bản Trôi Đột Ngột S1"

    sc_search = client.get(
        f"/api/projects/{project.public_id}/replay/scenarios/",
        {"search": "Trôi Đột Ngột", "ordering": "display_name"},
    )
    assert sc_search.status_code == 200
    assert [row["id"] for row in sc_search.data] == [str(scenario.public_id)]

    # 2. ReplaySession: rename while paused preserves cursor, state, version, seed (DN-24)
    policy = MaintenancePolicy.objects.create(
        project=project, version=1, policy_kind="b4", config={}, checksum="2" * 64
    )
    budget = LabelBudget.objects.create(
        project=project,
        episode_key="replay-ep-1",
        seed=1701,
        deadline_at=timezone.now() + timedelta(hours=1),
        total_quota=100,
    )
    session = ReplaySession.objects.create(
        project=project,
        policy=policy,
        policy_version=1,
        config_digest="3" * 64,
        budget=budget,
        episode_key="replay-ep-1",
        bundle_id=str(scenario.public_id),
        checksum="1" * 64,
        model="1",
        scenario="Sudden Drift S1",
        variant="default",
        source_kind="live_version",
        seed=1701,
        total_windows=4,
        mode="step",
        state="paused",
        version=5,
        cursor=2,
        scenario_input=scenario,
    )
    sess_patch = client.patch(
        f"/api/experiments/replays/{session.public_id}/metadata/",
        {"display_name": "BAF B4 Replay Lần 1"},
        format="json",
    )
    assert sess_patch.status_code == 200, sess_patch.data
    assert sess_patch.data["display_name"] == "BAF B4 Replay Lần 1"
    assert sess_patch.data["is_default_name"] is False
    assert sess_patch.data["cursor"] == 2
    assert sess_patch.data["state"] == "paused"
    assert sess_patch.data["version"] == 5
    assert sess_patch.data["scenario_display_name"] == "Kịch bản Trôi Đột Ngột S1"

    sess_search = client.get("/api/experiments/replays/", {"search": "Replay Lần 1", "ordering": "display_name"})
    assert sess_search.status_code == 200
    assert [row["id"] for row in sess_search.data["sessions"]] == [str(session.public_id)]

    # 3. ReplayMatrix: rename preserves title, spec, version, checksum
    matrix = ReplayMatrix.objects.create(
        project=project,
        title="B0-B4 Original Title",
        display_name="B0-B4 Original Title",
        state="running",
        version=3,
        baseline_policy_revision_id=uuid.uuid4(),
        spec={"seeds": [1701]},
        checksum="4" * 64,
    )
    mat_patch = client.patch(
        f"/api/experiments/matrices/{matrix.public_id}/metadata/",
        {"display_name": "Ma trận So sánh B0-B4"},
        format="json",
    )
    assert mat_patch.status_code == 200, mat_patch.data
    assert mat_patch.data["display_name"] == "Ma trận So sánh B0-B4"
    assert mat_patch.data["is_default_name"] is False
    assert mat_patch.data["title"] == "B0-B4 Original Title"
    assert mat_patch.data["version"] == 3
    assert mat_patch.data["checksum"] == "4" * 64

    mat_search = client.get(
        f"/api/projects/{project.public_id}/replay/matrices/",
        {"search": "Ma trận So sánh", "ordering": "display_name"},
    )
    assert mat_search.status_code == 200
    assert [row["id"] for row in mat_search.data] == [str(matrix.public_id)]

    # Reset matrix to default
    mat_reset = client.patch(
        f"/api/experiments/matrices/{matrix.public_id}/metadata/",
        {"display_name": None},
        format="json",
    )
    assert mat_reset.status_code == 200
    assert mat_reset.data["display_name"] == default_display_name(matrix.public_id, "matrix")
    assert mat_reset.data["is_default_name"] is True

    # Cross-tenant -> 404
    assert (
        other_client.patch(
            f"/api/experiments/replays/{session.public_id}/metadata/",
            {"display_name": "Hijack"},
            format="json",
        ).status_code
        == 404
    )
    assert (
        other_client.patch(
            f"/api/experiments/matrices/{matrix.public_id}/metadata/",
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
            f"/api/experiments/replays/{session.public_id}/metadata/",
            {"display_name": "After Delete"},
            format="json",
        ).status_code
        == 409
    )
    assert (
        client.patch(
            f"/api/experiments/matrices/{matrix.public_id}/metadata/",
            {"display_name": "After Delete"},
            format="json",
        ).status_code
        == 409
    )

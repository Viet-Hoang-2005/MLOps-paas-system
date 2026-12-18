import uuid
from datetime import timedelta

import pytest
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.utils import timezone
from rest_framework.test import APIClient

from apps.catalog.models import ModelProject
from apps.experiments.models import ReplayMatrix, ReplayPlan, ReplayPlanAssignment
from apps.experiments.tests.test_candidate_replay import world  # noqa: F401
from apps.experiments.tests.test_r3_matrix import _variant


def _make_tenant(email):
    User = get_user_model()
    user = User.objects.create_user(email=email, password="pw")
    group = Group.objects.get(name="self-service")
    user.groups.add(group)
    client = APIClient()
    client.force_authenticate(user=user)
    return user, client


@pytest.mark.django_db
def test_multitenant_quota_isolation_and_cross_uuid_probing(world, monkeypatch):  # noqa: F811
    monkeypatch.setattr("apps.experiments.tasks.reconcile_matrix.delay", lambda *args, **kwargs: None)
    monkeypatch.setattr("apps.experiments.tasks.reconcile_replay.delay", lambda *args, **kwargs: None)

    tenant_a = world.project.owner
    client_a = world.client
    project_a = world.project
    rev_a = project_a.config_revisions.get()
    dataset_a = world.dataset

    tenant_b, client_b = _make_tenant("tenant-b-r5@example.com")
    project_b = ModelProject.objects.create(owner=tenant_b, name="tenant-b-project", access_mode="private")

    # 1. Independent ReplayPlan quotas per tenant
    plan_small = ReplayPlan.objects.create(name="r5-small", replay_enabled=True, max_matrix_cells=1)
    plan_large = ReplayPlan.objects.create(name="r5-large", replay_enabled=True, max_matrix_cells=10)
    ReplayPlanAssignment.objects.update_or_create(account=tenant_a, defaults={"plan": plan_small})
    ReplayPlanAssignment.objects.update_or_create(account=tenant_b, defaults={"plan": plan_large})

    matrix_payload = {
        "title": "Tenant A Matrix",
        "policy_revision_ids": [str(rev_a.public_id)],
        "baseline_policy_revision_id": str(rev_a.public_id),
        "scenario_variants": [_variant("s1", "Delay 0", delay=0)],
        "seeds": [1701, 1702],
    }
    capped = client_a.post(
        f"/api/projects/{project_a.public_id}/replay/matrices/preview/", matrix_payload, format="json"
    ).json()
    assert capped["valid"] is False
    assert capped["max_cells"] == 1

    # Upgrade Tenant A to plan_large -> 2-cell matrix succeeds
    ReplayPlanAssignment.objects.update_or_create(account=tenant_a, defaults={"plan": plan_large})
    created_matrix = client_a.post(
        f"/api/projects/{project_a.public_id}/replay/matrices/",
        matrix_payload,
        format="json",
        HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()),
    )
    assert created_matrix.status_code == 201, created_matrix.json()
    matrix_id = created_matrix.json()["id"]

    # Create a Replay scenario & session for Tenant A
    scenario_res = client_a.post(
        f"/api/projects/{project_a.public_id}/replay/scenarios/",
        {
            "document": {
                "kind": "replay.scenario",
                "schema_version": 1,
                "title": "Tenant A Scenario",
                "seed": 1701,
                "bindings": {
                    "policy_revision_id": str(rev_a.public_id),
                    "dataset_id": str(dataset_a.public_id),
                    "champion_version_id": str(world.version.public_id),
                },
                "scoring": {"source": "live_version", "batch_size": 16, "max_concurrency": 1},
                "event_clock": {"start_at": "2026-01-01T00:00:00Z", "seconds_per_sample": 10},
                "label_clock": {"mode": "fixed_delay", "delay_windows_min": 0, "delay_windows_max": 0},
                "pace": {"mode": "step", "window_wall_seconds": 60},
                "limits": {
                    "max_rows": 32,
                    "max_windows": 2,
                    "max_predictions": 32,
                    "deadline_at": (timezone.now() + timedelta(days=1)).isoformat().replace("+00:00", "Z"),
                    "max_wall_seconds": 3600,
                },
                "isolation": "isolated",
                "execution_mode": "record_only",
            }
        },
        format="json",
    )
    assert scenario_res.status_code == 201, scenario_res.json()
    scenario_id = scenario_res.json()["id"]

    session_res = client_a.post(
        "/api/experiments/replays/",
        {"scenario_id": scenario_id, "mode": "step", "rerun_of_session_id": None},
        format="json",
        HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()),
    )
    assert session_res.status_code == 201, session_res.json()
    session_id = session_res.json()["id"]

    # 2. Cross-tenant UUID probing: Tenant B must be denied (403/404) on EVERY Tenant A endpoint
    cross_get_urls = [
        f"/api/projects/{project_a.public_id}/datasets/",
        f"/api/projects/{project_a.public_id}/datasets/{dataset_a.public_id}/",
        f"/api/projects/{project_a.public_id}/ct/configurations/",
        f"/api/projects/{project_a.public_id}/ct/configurations/setup/",
        f"/api/projects/{project_a.public_id}/ct/configurations/live/",
        f"/api/projects/{project_a.public_id}/ct/configurations/{rev_a.public_id}/",
        f"/api/projects/{project_a.public_id}/ct/configurations/{rev_a.public_id}/export/",
        f"/api/projects/{project_a.public_id}/ct/configurations/{rev_a.public_id}/baseline/",
        f"/api/projects/{project_a.public_id}/ct/labeling-inbox/",
        f"/api/projects/{project_a.public_id}/replay/scenarios/",
        f"/api/projects/{project_a.public_id}/replay/matrices/",
        f"/api/experiments/replays/{session_id}/",
        f"/api/experiments/replays/{session_id}/report/",
        f"/api/experiments/matrices/{matrix_id}/",
        "/api/admin/plans/",
    ]
    for url in cross_get_urls:
        res = client_b.get(url)
        assert res.status_code in (403, 404), f"Expected 403/404 for Tenant B GET {url}, got {res.status_code}"

    # Tenant B cannot control Tenant A's matrix or session or compare Tenant A's session
    assert client_b.post(
        f"/api/experiments/matrices/{matrix_id}/start/",
        {"expected_version": 1},
        format="json",
        HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()),
    ).status_code in (403, 404)
    assert client_b.post(
        f"/api/experiments/replays/{session_id}/start/",
        {"expected_version": 1},
        format="json",
        HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()),
    ).status_code in (403, 404)
    assert client_b.post(
        "/api/experiments/replays/compare/",
        {"session_ids": [session_id, str(uuid.uuid4())]},
        format="json",
    ).status_code in (403, 404)

    # 3. Deactivating / deleting Tenant A's project isolates cleanup and leaves Tenant B untouched
    project_a.is_active = False
    project_a.deletion_state = "deleting"
    project_a.save(update_fields=["is_active", "deletion_state"])

    assert client_a.get(f"/api/experiments/matrices/{matrix_id}/").status_code == 404
    assert client_a.get(f"/api/experiments/replays/{session_id}/").status_code == 404

    # Tenant B's own project remains fully accessible
    assert client_b.get(f"/api/projects/{project_b.public_id}/ct/configurations/setup/").status_code == 200
    assert ReplayMatrix.objects.filter(public_id=matrix_id).exists()

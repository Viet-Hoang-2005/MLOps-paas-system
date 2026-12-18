import copy
import uuid
from datetime import timedelta

import pytest
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APIClient

from apps.ctconfig.models import BaselineRun, ConfigRevision
from apps.experiments import matrix as matrix_service
from apps.experiments.models import ReplayMatrix, ReplayMatrixCell, ReplayPlan, ReplaySession
from apps.experiments.tasks import reconcile_matrix
from apps.experiments.tests.test_candidate_replay import candidate_world, world  # noqa: F401
from common.contracts import validator


def _clone_published_revision(case, *, title="B4 Conservative", audit_every=4, window_size=None):
    base_rev = case.project.config_revisions.order_by("revision").first()
    doc = copy.deepcopy(base_rev.document)
    doc["title"] = title
    doc["audit"]["every_n_windows"] = audit_every
    if window_size is not None:
        doc["window"]["size_rows"] = window_size
    case.project.config_revisions.filter(state="published").update(state="superseded")
    new_rev = ConfigRevision.objects.create(
        project=case.project,
        revision=case.project.config_revisions.count() + 1,
        state="published",
        parent=base_rev,
        document=doc,
        checksum=validator.checksum(doc),
        provenance="user_chosen",
        published_at=timezone.now(),
    )
    base_job = base_rev.baselines.first()
    BaselineRun.objects.create(
        project=case.project,
        revision=new_rev,
        version=base_job.version,
        dataset_id=base_job.dataset_id,
        inputs={**base_job.inputs, "revision_sha256": new_rev.checksum},
        state="ready",
        result=base_job.result,
    )
    return base_rev, new_rev


def _variant(key="fast", title="Fast labels", delay=0, max_rows=32, max_windows=2):
    return {
        "key": key,
        "title": title,
        "execution_mode": "record_only",
        "scoring": {"source": "live_version", "batch_size": 16, "max_concurrency": 1},
        "event_clock": {"start_at": "2026-01-01T00:00:00Z", "seconds_per_sample": 10},
        "label_clock": {"mode": "fixed_delay", "delay_windows_min": delay, "delay_windows_max": delay},
        "pace": {"mode": "continuous", "window_wall_seconds": 60},
        "limits": {
            "max_rows": max_rows,
            "max_windows": max_windows,
            "max_predictions": max_rows,
            "deadline_at": (timezone.now() + timedelta(days=1)).isoformat().replace("+00:00", "Z"),
            "max_wall_seconds": 3600,
        },
    }


@pytest.mark.django_db
def test_versioned_rq1_templates_endpoint_and_schema(world):  # noqa: F811
    res = world.client.get(f"/api/projects/{world.project.public_id}/ct/configurations/templates/")
    assert res.status_code == 200, res.json()
    body = res.json()
    assert body["version"] == "rq1-v1"
    ids = [item["id"] for item in body["templates"]]
    assert ids == ["b4-default", "b4-conservative", "b4-high-audit", "b4-low-budget"]
    for item in body["templates"]:
        assert validator.validate(item["document"], kind="ct.policy").valid


@pytest.mark.django_db
def test_matrix_preview_compatibility_and_plan_cap(world):  # noqa: F811
    rev1, rev2 = _clone_published_revision(world, title="B4 Conservative", audit_every=4)
    url = f"/api/projects/{world.project.public_id}/replay/matrices/preview/"

    payload = {
        "title": "B4 Comparison",
        "policy_revision_ids": [str(rev1.public_id), str(rev2.public_id)],
        "baseline_policy_revision_id": str(rev1.public_id),
        "scenario_variants": [_variant("delay0", "Delay 0", delay=0), _variant("delay2", "Delay 2", delay=2)],
        "seeds": [1701, 1702],
    }
    res = world.client.post(url, payload, format="json")
    assert res.status_code == 200, res.json()
    data = res.json()
    assert data["valid"] is True
    assert data["cell_count"] == 8
    assert data["max_cells"] == 18
    assert data["compatibility"]["compatible"] is True
    assert data["estimate"]["total_windows"] == 16
    assert data["checksum"]

    # Exceeding ReplayPlan.max_matrix_cells is rejected cleanly
    plan = ReplayPlan.objects.get(name="self-service")
    plan.max_matrix_cells = 4
    plan.save(update_fields=["max_matrix_cells"])
    capped = world.client.post(url, payload, format="json").json()
    assert capped["valid"] is False
    assert any("limit of 4 cells" in err["message"] for err in capped["errors"])
    plan.max_matrix_cells = 18
    plan.save(update_fields=["max_matrix_cells"])

    # Window size mismatch across policy revisions is rejected
    _, rev3 = _clone_published_revision(world, title="Different Window", window_size=32)
    mismatch = world.client.post(
        url,
        {**payload, "policy_revision_ids": [str(rev1.public_id), str(rev3.public_id)], "scenario_variants": [_variant()]},
        format="json",
    ).json()
    assert mismatch["valid"] is False
    assert any("window size" in err["message"] for err in mismatch["errors"])


@pytest.mark.django_db
def test_matrix_sequential_orchestration_comparison_export_and_isolation(world, monkeypatch):  # noqa: F811
    rev1, rev2 = _clone_published_revision(world, title="B4 Conservative", audit_every=4)
    monkeypatch.setattr("apps.experiments.tasks.reconcile_matrix.delay", lambda *args, **kwargs: None)
    monkeypatch.setattr("apps.experiments.tasks.reconcile_replay.delay", lambda *args, **kwargs: None)

    create_url = f"/api/projects/{world.project.public_id}/replay/matrices/"
    payload = {
        "title": "2x1x2 Matrix",
        "policy_revision_ids": [str(rev1.public_id), str(rev2.public_id)],
        "baseline_policy_revision_id": str(rev1.public_id),
        "scenario_variants": [_variant("s1", "Delay 0", delay=0)],
        "seeds": [1701, 1702],
    }
    created = world.client.post(create_url, payload, format="json", HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()))
    assert created.status_code == 201, created.json()
    matrix_data = created.json()
    matrix_id = matrix_data["id"]
    assert matrix_data["state"] == "ready"
    assert matrix_data["counts"]["total"] == 4
    assert matrix_data["counts"]["queued"] == 4

    # Start matrix
    start_res = world.client.post(
        f"/api/experiments/matrices/{matrix_id}/start/",
        {"expected_version": matrix_data["version"]},
        format="json",
        HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()),
    )
    assert start_res.status_code == 200, start_res.json()
    assert start_res.json()["state"] == "running"

    # Reconcile dispatches ONLY cell 1 (respects one_active_replay_per_project)
    reconcile_matrix(matrix_id)
    matrix_obj = ReplayMatrix.objects.get(public_id=matrix_id)
    cells = list(matrix_obj.cells.order_by("ordinal"))
    assert cells[0].state == "running" and cells[0].session_id is not None, cells[0].error
    assert all(c.state == "queued" for c in cells[1:])
    assert ReplaySession.objects.filter(project=world.project).count() == 1

    # Simulate finishing each cell sequentially with deterministic summaries
    fake_errors = [0.10, 0.12, 0.08, 0.09]
    fake_labels = [100, 110, 80, 90]
    for idx, cell in enumerate(cells):
        cell.refresh_from_db()
        assert cell.state == "running"
        sess = cell.session
        sess.state = "completed"
        sess.save(update_fields=["state"])
        real_summary = matrix_service.summarize_session(sess)
        real_summary["window_count"] = real_summary["total_windows"]
        real_summary["mean_observed_error"] = fake_errors[idx]
        real_summary["total_labels_used"] = fake_labels[idx]
        real_summary["retrain_triggers"] = idx % 2
        monkeypatch.setattr(matrix_service, "summarize_session", lambda _s, snap=real_summary: snap)
        reconcile_matrix(matrix_id)

    matrix_obj.refresh_from_db()
    assert matrix_obj.state == "completed"
    assert matrix_obj.cells.filter(state="completed").count() == 4

    # Verify detail, aggregation, paired seed-by-seed delta, and CSV/JSON export
    detail = world.client.get(f"/api/experiments/matrices/{matrix_id}/").json()
    comp = detail["comparison"]
    assert comp["compatibility"]["compatible"] is True
    assert len(comp["aggregated"]) == 2
    assert len(comp["paired"]) == 1
    pair = comp["paired"][0]
    assert pair["paired_seeds"] == [1701, 1702]
    # rev2 errors (0.08, 0.09) minus rev1 errors (0.10, 0.12) => deltas (-0.02, -0.03) => mean -0.025
    assert pair["deltas"]["mean_observed_error"]["mean"] == pytest.approx(-0.025, abs=1e-5)
    assert pair["deltas"]["total_labels_used"]["mean"] == pytest.approx(-20.0, abs=1e-5)

    csv_res = world.client.get(f"/api/experiments/matrices/{matrix_id}/?download=csv")
    assert csv_res.status_code == 200
    assert "text/csv" in csv_res["Content-Type"]
    assert "aggregated" in csv_res.content.decode()
    assert "paired" in csv_res.content.decode()

    # Ad-hoc compare endpoint
    session_ids = [c["session_id"] for c in detail["cells"]]
    cmp_res = world.client.post(
        "/api/experiments/replays/compare/",
        {"session_ids": session_ids, "baseline_policy_id": str(rev1.public_id)},
        format="json",
    )
    assert cmp_res.status_code == 200, cmp_res.json()
    assert cmp_res.json()["compatibility"]["compatible"] is True
    assert len(cmp_res.json()["sessions"]) == 4

    # Tenant isolation: another user cannot access matrix or compare sessions
    User = get_user_model()
    other = User.objects.create_user(email="other-r3@example.com", password="pw")
    other_client = APIClient()
    other_client.force_authenticate(user=other)
    assert other_client.get(f"/api/experiments/matrices/{matrix_id}/").status_code in (403, 404)
    assert other_client.post(
        "/api/experiments/replays/compare/", {"session_ids": session_ids}, format="json"
    ).status_code in (403, 404)


@pytest.mark.django_db
def test_matrix_pause_resume_stop_and_retry_failed(world, monkeypatch):  # noqa: F811
    rev1, rev2 = _clone_published_revision(world, title="B4 Conservative", audit_every=4)
    monkeypatch.setattr("apps.experiments.tasks.reconcile_matrix.delay", lambda *args, **kwargs: None)
    monkeypatch.setattr("apps.experiments.tasks.reconcile_replay.delay", lambda *args, **kwargs: None)

    create_url = f"/api/projects/{world.project.public_id}/replay/matrices/"
    payload = {
        "title": "Control Test Matrix",
        "policy_revision_ids": [str(rev1.public_id), str(rev2.public_id)],
        "baseline_policy_revision_id": str(rev1.public_id),
        "scenario_variants": [_variant("s1", "Delay 0", delay=0)],
        "seeds": [1701],
    }
    created = world.client.post(create_url, payload, format="json", HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4())).json()
    mid = created["id"]
    ver = created["version"]

    # Start -> reconcile dispatches cell 1
    res = world.client.post(
        f"/api/experiments/matrices/{mid}/start/", {"expected_version": ver}, format="json",
        HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()),
    )
    assert res.status_code == 200
    ver = res.json()["version"]
    reconcile_matrix(mid)

    # Pause while cell 1 running -> pausing -> cell 1 fails -> paused
    res = world.client.post(
        f"/api/experiments/matrices/{mid}/pause/", {"expected_version": ver}, format="json",
        HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()),
    )
    assert res.status_code == 200 and res.json()["state"] == "pausing"
    ver = res.json()["version"]

    cell1 = ReplayMatrixCell.objects.filter(matrix__public_id=mid, ordinal=1).first()
    cell1.session.state = "failed"
    cell1.session.error = "simulated failure"
    cell1.session.save(update_fields=["state", "error"])
    reconcile_matrix(mid)

    m = ReplayMatrix.objects.get(public_id=mid)
    assert m.state == "paused"
    assert m.cells.get(ordinal=1).state == "failed"
    assert m.cells.get(ordinal=2).state == "queued"

    # Retry failed -> resets cell 1 to queued and resumes running
    res = world.client.post(
        f"/api/experiments/matrices/{mid}/retry_failed/", {"expected_version": m.version}, format="json",
        HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()),
    )
    assert res.status_code == 200 and res.json()["state"] == "running"
    assert m.cells.get(ordinal=1).state == "queued"

    # Stop immediately while no cell is running -> stopped, all queued cells stopped
    res = world.client.post(
        f"/api/experiments/matrices/{mid}/stop/", {"expected_version": res.json()["version"]}, format="json",
        HTTP_IDEMPOTENCY_KEY=str(uuid.uuid4()),
    )
    assert res.status_code == 200 and res.json()["state"] == "stopped"
    assert m.cells.filter(state="stopped").count() == 2

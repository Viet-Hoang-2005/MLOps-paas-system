from datetime import timedelta

import pytest

from apps.ct import policy
from apps.ct.evidence import create_window
from apps.ct.labeling import submit_feedback
from apps.ct.models import MaintenancePolicy
from ct_statistics import newcombe

from . import test_automation, test_core

case = test_core.case
pytestmark = pytest.mark.django_db


def test_quality_permissions_and_empty_episode(case, settings, django_user_model):
    url = f"/api/projects/{case.project.public_id}/ct/quality-history/"
    owner = test_core.jwt_client(case.project.owner)
    stranger = test_core.jwt_client(django_user_model.objects.create_user("other@example.com", "password"))
    assert stranger.get(url).status_code == 404
    assert owner.get(url).json()["results"] == []
    assert owner.get(url, {"episode_key": "unknown"}).json()["episode_active"] is False
    settings.CT_ENABLED = False
    assert owner.get(url).status_code == 404


def test_historical_series_and_legacy_decisions(case):
    run = test_automation.make_candidate(case, test_automation.setup(case))
    run.evaluation_gate.evaluated_at = run.created_at + timedelta(seconds=1)
    run.evaluation_gate.save()
    run.state = "rolled_back"
    run.cutover_at = run.created_at + timedelta(seconds=2)
    run.completed_at = run.created_at + timedelta(seconds=3)
    run.save()
    window = case.window
    window.policy.is_active = False
    window.policy.save()
    window.drift = {"has_drift": True, "private": "hidden"}
    window.estimator = {"atc_error": 0, "private": "hidden"}
    window.save()
    run.decision.evidence = {"private": "hidden"}
    run.decision.save()
    new = MaintenancePolicy.objects.create(
        project=case.project, version=2, policy_kind="b4", checksum="next", is_active=True,
        config={**window.policy.config, "episode": "next", "reference_errors": {"errors": 2, "rows": 4}},
    )
    budget = case.project.label_budgets.create(
        episode_key="next", total_quota=1, deadline_at=case.now + timedelta(minutes=10),
    )
    create_window(new, budget, run.candidate_id, window.ends_at, case.now)
    owner = test_core.jwt_client(case.project.owner)
    root = f"/api/projects/{case.project.public_id}/ct/"
    assert owner.get(root + "quality-history/").json()["results"][0]["reference_error"] == .5
    params = {"episode_key": case.budget.episode_key}
    history = owner.get(root + "quality-history/", params).json()
    assert history["episode_active"] is False
    point, = history["results"]
    assert "hidden" not in str(point)
    assert point["champion_id"] == str(case.champion.public_id)
    assert point["policy_version"] == 1 and point["reference_error"] == 0
    assert point["atc_error"] == 0 and point["cbpe_error"] is None and point["has_drift"]
    assert point["observed_error"] is None and point["labels_observed"] == 0
    assert [e["kind"] for e in point["events"]] == ["trigger", "gate", "cutover", "rollback"]
    assert all(e["run_id"] == str(run.public_id) and e["at"] for e in point["events"])
    assert owner.get(root + "maintenance-runs/", {"episode_key": "next"}).json()["count"] == 0
    detail = owner.get(root + f"evidence-windows/{window.public_id}/").json()
    assert detail["decisions"][0]["evidence"] == {"recorded": False}
    for path in ("maintenance-runs/", "evidence-windows/", "label-requests/"):
        assert owner.get(root + path).json()["episode_active"] is True
        response = owner.get(root + path, params).json()
        assert response["episode_active"] is False
        assert response["count"] == (0 if path == "label-requests/" else 1)
    budget.deadline_at = case.now
    budget.save()
    assert owner.get(root + "maintenance-runs/").json()["episode_active"] is False


@pytest.mark.parametrize("positives", [0, 3])
def test_decision_snapshots_and_history(case, positives, django_assert_max_num_queries):
    test_automation.setup(case)
    window = case.window
    window.policy.config["pilot_model"]["m1"] = 4
    window.policy.save()
    test_core.seal(case)
    window.drift = {"has_drift": True}
    window.save()
    event = test_automation.claimed(case, "evaluate-window", window.public_id)
    assert not policy.evaluate(event, window)
    request = window.label_requests.get()
    owner = test_core.jwt_client(case.project.owner)
    root = f"/api/projects/{case.project.public_id}/ct/"
    for i, item in enumerate(request.items.all()):
        submit_feedback(request, item.public_id, str(int(i < positives)), f"label-{i}")
        if i == 0:
            point, = owner.get(root + "quality-history/").json()["results"]
            assert point["labels_observed"] == 1
            assert point["observed_error"] == int(positives > 0)
    assert not policy.evaluate(event, window)
    first = window.decisions.first()
    assert first.evidence["triggers"] == ["audit", "drift", "cbpe"]
    first.evidence.update(private="hidden", delta_harm=.9)
    first.save()
    window.policy.is_active = False
    window.policy.save()
    MaintenancePolicy.objects.create(
        project=case.project, version=2, policy_kind="b4", checksum="next", is_active=True,
        config={"episode": case.budget.episode_key, "pilot_model": {"delta_harm": .8}},
    )
    rows = owner.get(root + f"evidence-windows/{window.public_id}/").json()["decisions"]
    assert rows[0]["evidence"]["observed_error"] is None
    assert rows[0]["evidence"]["sample_count"] == 0
    assert rows[0]["evidence"]["delta_harm"] == .02
    assert "hidden" not in str(rows)
    assert rows[1]["reason"] == ("confirmed_harm" if positives else "round_two")
    for row in rows[1:]:
        evidence = row["evidence"]
        assert evidence["recorded"] and evidence["round"] == (1 if positives else 2)
        assert evidence["sample_count"] == 4 and evidence["positive_labels"] == positives
        assert evidence["min_positive_labels"] == 1 and evidence["tau_disagree"] == 1
        assert evidence["interval"] == pytest.approx(newcombe(positives, 4, 0, 20000))
        assert evidence["observed_error"] == positives / 4
        assert evidence["disagreement"] == pytest.approx(abs(.72 - positives / 4))
    with django_assert_max_num_queries(11):
        point, = owner.get(root + "quality-history/").json()["results"]
    assert point["observed_error"] == positives / 4 and point["labels_observed"] == 4
    assert point["events"][0]["request_id"] == str(request.public_id)

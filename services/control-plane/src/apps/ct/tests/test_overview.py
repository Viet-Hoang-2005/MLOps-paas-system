from datetime import timedelta

import pytest
from django.utils import timezone

from apps.catalog.models import ModelProject
from apps.ct.evidence import create_window
from apps.ct.labeling import release, reserve, submit_feedback
from apps.ct.models import LabelBudget, LabelRequest

from . import test_core

case = test_core.case
pytestmark = pytest.mark.django_db


@pytest.mark.parametrize("path", ["overview/", "label-budgets/"])
def test_episode_access(case, path, django_user_model, settings):
    owner = test_core.jwt_client(case.project.owner)
    other = ModelProject.objects.create(owner=case.project.owner, name="Empty")
    url = f"/api/projects/{other.public_id}/ct/{path}"
    assert owner.get(url).json()["configured"] is False
    assert owner.get(url, {"episode_key": case.budget.episode_key}).status_code == 404
    stranger = test_core.jwt_client(django_user_model.objects.create_user("other@example.com", "password"))
    url = f"/api/projects/{case.project.public_id}/ct/{path}"
    assert stranger.get(url).status_code == 404
    settings.CT_ENABLED = False
    assert owner.get(url).status_code == 404


def test_overview_and_lists_follow_selected_episode(case):
    project, window = case.project, case.window
    owner = test_core.jwt_client(project.owner)
    root = f"/api/projects/{project.public_id}/ct/"
    old = window.policy
    old.config.update(mode="replay", episode=case.budget.episode_key, champion_pk=case.champion.pk)
    old.is_active = False
    old.save()
    latest = create_window(old, case.budget, case.champion.pk, window.starts_at - timedelta(hours=1), window.starts_at)
    decision = latest.decisions.create(policy=old, expected_champion=case.champion, action="retrain")
    run = project.maintenance_runs.create(decision=decision, expected_champion=case.champion)
    champion = project.versions.create(version="2")
    policy = project.maintenance_policies.create(
        version=2, is_active=True, policy_kind="b4", checksum="new",
        config={**old.config, "episode": "next", "mode": "live", "champion_pk": champion.pk},
    )
    budget = project.label_budgets.create(episode_key="next", total_quota=100, deadline_at=case.now + timedelta(hours=1))
    current = owner.get(root + "overview/").json()
    assert current["episode_key"] == "next"
    assert current["episode_active"] is True
    assert current["episode_keys"] == ["next", case.budget.episode_key]
    assert current["champion_id"] == str(champion.public_id)
    assert current["mode"] == "live" and current["latest_window"] is None
    create_window(policy, budget, champion.pk, window.ends_at, case.now)
    params = {"episode_key": case.budget.episode_key}
    previous = owner.get(root + "overview/", params).json()
    assert previous["episode_active"] is False
    assert previous["champion_id"] == str(case.champion.public_id)
    assert previous["mode"] == "replay" and previous["policy_version"] == 1
    assert previous["policy_checksum"] == old.checksum
    assert previous["latest_window"]["id"] == str(latest.public_id)
    assert previous["latest_run"]["id"] == str(run.public_id)
    rows = owner.get(root + "evidence-windows/", params).json()["results"]
    assert [row["ordinal"] for row in rows] == [2, 1]
    assert owner.get(root + "maintenance-runs/", {"episode_key": "next"}).json()["count"] == 0
    budgets = owner.get(root + "label-budgets/", {"episode_key": "next"}).json()["results"]
    assert len(budgets) == 1 and budgets[0]["unallocated"] == 100


def test_budget_matches_reservations_retries_and_ledger(case):
    owner = test_core.jwt_client(case.project.owner)
    root = f"/api/projects/{case.project.public_id}/ct/"

    def budget():
        return owner.get(root + "label-budgets/").json()["results"][0]

    case.window.status = "sealed"
    case.window.save(update_fields=["status"])
    case.budget.total_quota = 10
    case.budget.save()
    for pool in ("verify", "train", "gate"):
        for rank in (1, 2):
            case.window.samples.create(prediction=test_core.prediction(case), pool=pool, randomized_rank=rank)
        values = {"purpose": pool, "count": 2, "round": 1, "expires_at": case.budget.deadline_at}
        result = reserve(case.window, values, pool)
        assert reserve(case.window, values, pool) == result
        assert budget()["pools"][pool]["held"] == 2
        row = LabelRequest.objects.get(public_id=result["id"])
        item = row.items.first()
        feedback = submit_feedback(row, item.public_id, "1", pool)
        assert submit_feedback(row, item.public_id, "1", pool) == feedback
        assert budget()["pools"][pool]["held"] == 1
        if pool == "gate":
            row.expires_at = timezone.now() - timedelta(seconds=1)
            row.save(update_fields=["expires_at"])
            assert release(row)["status"] == "expired"
        else:
            assert release(row, key=pool)["status"] == "cancelled"
            assert release(row, key=pool)["status"] == "cancelled"
        case.budget.refresh_from_db()
        quota = getattr(case.budget, f"{pool}_quota")
        assert budget()["pools"][pool] == {
            "quota": quota, "held": 0, "used": 1, "available": quota - 1, "ledger_used": 1,
        }
    for attempt in (1, 2):
        case.window.decisions.create(
            policy=case.window.policy, expected_champion=case.champion, action="hold",
            evaluation_attempt=attempt, verify_label_count=1,
        )
    assert budget()["total"] == {"quota": 10, "held": 0, "used": 3, "available": 7, "ledger_used": 3}
    assert budget()["unallocated"] == 1
    assert owner.get(root + "overview/").json()["latest_request"]["id"] == result["id"]
    assert owner.get(root + "label-requests/", {"episode_key": "other"}).json()["count"] == 0
    LabelBudget.objects.filter(pk=case.budget.pk).update(verify_used=2)
    assert budget()["pools"]["verify"]["used"] == 2
    assert budget()["pools"]["verify"]["ledger_used"] == 1

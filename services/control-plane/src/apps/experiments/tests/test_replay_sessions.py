import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from types import SimpleNamespace
from unittest.mock import Mock
from uuid import uuid4

import pytest
from django.contrib.auth.models import Permission
from django.db import close_old_connections, connection
from django.utils import timezone
from rest_framework.test import APIClient

from apps.ct import policy
from apps.ct.evidence import create_window
from apps.ct.labeling import enqueue, reserve, submit_feedback
from apps.ct.models import CTCommandReceipt, LabelRequest, MaintenanceRun
from apps.ct.tests import test_automation, test_core
from apps.experiments.models import ReplaySession
from apps.experiments.tasks import reconcile_replay, scan_replays

case = test_core.case
pytestmark = pytest.mark.django_db
URL = "/api/experiments/replays/"


def post(client, data, suffix="", key=None):
    return client.post(URL + suffix, data, format="json", HTTP_IDEMPOTENCY_KEY=key or str(uuid4()))


def action(case, name, *, version=None, key=None, status=200):
    session = ReplaySession.objects.get()
    result = post(case.client, {"expected_version": version or session.version}, f"{session.public_id}/{name}/", key)
    assert result.status_code == status, result.content
    return result.json()


@pytest.fixture
def demo(case, monkeypatch):
    test_automation.setup(case)
    config = case.window.policy.config
    config["pilot_lock_sha256"] = "a" * 64
    case.window.policy.save(update_fields=["config"])
    owner = case.project.owner
    owner.user_permissions.add(Permission.objects.get(codename="control_replay"))
    case.client = APIClient()
    case.client.force_authenticate(owner)
    case.bundle = {
        "id": "demo",
        "project_id": str(case.project.public_id),
        "project_name": case.project.name,
        "episode_key": case.budget.episode_key,
        "model": config["model"],
        "scenario": "fixture",
        "variant": "sample",
        "seed": case.budget.seed,
        "checksum": "b" * 64,
        "total_windows": 2,
        "policy_version": 1,
        "source_kind": "fixture",
        "issues": [],
    }
    case.body = {
        "project_id": str(case.project.public_id),
        "episode_key": case.budget.episode_key,
        "bundle_id": "demo",
        "checksum": case.bundle["checksum"],
        "expected_version": 1,
        "mode": "step",
    }
    case.adapter = SimpleNamespace(
        list_bundles=Mock(return_value=[case.bundle]),
        register_next=Mock(return_value=case.window),
        deliver_feedback=Mock(),
    )
    monkeypatch.setitem(sys.modules, "apps.experiments.replay_input", case.adapter)
    case.publish = Mock()
    monkeypatch.setattr(reconcile_replay, "delay", case.publish)
    return case


def create(demo, mode="step", key=None):
    result = post(demo.client, {**demo.body, "mode": mode}, key=key)
    assert result.status_code == 201, result.content
    return result.json()


def tick(demo):
    session_id = str(ReplaySession.objects.get().public_id)
    reconcile_replay(session_id)
    return demo.client.get(f"{URL}{session_id}/").json()


def start_window(demo):
    create(demo)
    action(demo, "advance")
    tick(demo)
    test_core.seal(demo)


def request_labels(demo, count=2):
    data = {"purpose": "verify", "round": 1, "count": count, "expires_at": demo.now + timedelta(minutes=5)}
    reserved = reserve(demo.window, data, "test")
    return LabelRequest.objects.get(public_id=reserved["id"])


def test_permissions_and_project_scope(demo, django_user_model):
    user = django_user_model.objects.create_user("other@example.com", "password")
    client = APIClient()
    assert client.get(URL).status_code == 401
    user.user_permissions.add(Permission.objects.get(codename="view_benchmarkreport"))
    client.force_authenticate(user)
    assert client.get(URL).status_code == 403
    assert post(client, demo.body).status_code == 403
    user.user_permissions.add(Permission.objects.get(codename="control_replay"))
    client.force_authenticate(django_user_model.objects.get(pk=user.pk))
    row = create(demo)
    assert client.get(URL).json() == {"sessions": [], "bundles": []}
    assert post(client, demo.body).status_code == 404
    assert client.get(URL + row["id"] + "/").status_code == 404
    assert post(client, {"expected_version": 1}, row["id"] + "/advance/").status_code == 404
    demo.adapter.list_bundles.assert_called_once_with(demo.project)
    demo.project.is_active = False
    demo.project.save()
    assert demo.client.get(URL).json() == {"sessions": [], "bundles": []}
    assert post(demo.client, demo.body).status_code == 404


def test_catalog_and_pins(demo, settings):
    assert demo.client.get(URL).json() == {"bundles": [demo.bundle], "sessions": []}
    assert demo.client.post(URL, demo.body, format="json").status_code == 400
    assert post(demo.client, {**demo.body, "path": "unsupported"}).status_code == 400
    for field, value in [("checksum", "c" * 64), ("episode_key", "changed"), ("expected_version", 2)]:
        assert post(demo.client, {**demo.body, field: value}).status_code == 409
    demo.adapter.list_bundles.return_value = []
    assert post(demo.client, demo.body).status_code == 404
    demo.adapter.list_bundles.return_value = [demo.bundle]
    settings.CT_ENABLED = False
    assert demo.client.get(URL).json()["bundles"][0]["issues"]
    assert post(demo.client, demo.body).status_code == 409
    settings.CT_ENABLED = True
    demo.project.active_deployment = None
    demo.project.save()
    assert post(demo.client, demo.body).status_code == 409
    assert not ReplaySession.objects.exists()


def test_serialized_receipts_double_next_and_restart(demo, django_capture_on_commit_callbacks):
    row = create(demo, key="create")
    assert row["state"] == "ready" and row["cursor"] == 0
    assert post(demo.client, demo.body).status_code == 409
    assert post(demo.client, {**demo.body, "mode": "continuous"}, key="create").status_code == 409
    with django_capture_on_commit_callbacks(execute=True):
        running = action(demo, "advance", key="next")
        demo.publish.assert_not_called()
    demo.publish.assert_called_once_with(row["id"])
    demo.publish.reset_mock()
    assert create(demo, key="create") == row
    assert action(demo, "advance", version=1, key="next") == running
    action(demo, "advance", version=1, status=409)
    action(demo, "stop", key="next", status=409)
    action(demo, "advance", status=409)
    assert CTCommandReceipt.objects.count() == 2
    assert demo.client.get(URL + row["id"] + "/").json() == running
    demo.adapter.register_next.assert_not_called()
    scan_replays()
    demo.publish.assert_called_once_with(row["id"])
    first = tick(demo)
    assert first["window_id"] == str(demo.window.public_id)
    assert tick(demo)["cursor"] == 0
    demo.adapter.register_next.assert_called_once()
    action(demo, "advance", status=409)
    test_core.seal(demo)
    assert tick(demo)["cursor"] == 0
    policy.terminal(demo.window)
    paused = tick(demo)
    assert paused["state"] == "paused" and paused["cursor"] == 1
    assert tick(demo) == paused
    action(demo, "advance", version=running["version"], status=409)
    window = create_window(demo.window.policy, demo.budget, demo.champion.pk, demo.window.ends_at, demo.now)
    demo.adapter.register_next.return_value = window
    action(demo, "advance")
    assert tick(demo)["window_id"] == str(window.public_id)
    policy.terminal(window)
    result = tick(demo)
    assert result["state"] == "completed" and result["cursor"] == 2
    assert not result["allowed_actions"] and tick(demo) == result
    assert ReplaySession.objects.get().windows.count() == 2


def test_continuous_pause_and_one_step_from_paused(demo):
    create(demo, mode="continuous")
    action(demo, "start")
    assert action(demo, "pause")["state"] == "paused"
    tick(demo)
    demo.adapter.register_next.assert_not_called()
    action(demo, "resume")
    tick(demo)
    assert action(demo, "pause")["state"] == "pausing"
    action(demo, "resume", status=409)
    policy.terminal(demo.window)
    assert tick(demo)["state"] == "paused"
    action(demo, "advance")
    demo.adapter.register_next.return_value = None
    assert "telemetry" in tick(demo)["wait_reason"]
    action(demo, "advance", status=409)
    action(demo, "stop")
    assert tick(demo)["state"] == "stopped"


def test_feedback_and_stop_preserve_commits_and_wait_for_ct(demo):
    start_window(demo)
    request = request_labels(demo)
    item = request.items.first()
    submit_feedback(request, item.public_id, "1", "feedback")
    demo.adapter.deliver_feedback.side_effect = OSError("private detail")
    row = tick(demo)
    assert "Retrying" in row["wait_reason"] and "private detail" not in str(row)
    assert row["deadline_at"] == request.expires_at.isoformat()
    stopping = action(demo, "stop")
    assert "B4" in stopping["wait_reason"]
    assert stopping["deadline_at"] == demo.budget.deadline_at.isoformat()
    assert tick(demo)["state"] == "stopping"
    demo.adapter.deliver_feedback.assert_called_once()
    demo.budget.refresh_from_db()
    assert demo.budget.verify_used == 1 and demo.budget.verify_held == 0
    assert request.ledger_entries.filter(entry_type="release").count() == 1
    policy.terminal(demo.window)
    assert tick(demo)["state"] == "stopped"
    assert tick(demo)["state"] == "stopped"


def test_stop_recovery_cancels_late_b4_requests_on_earlier_window(demo):
    start_window(demo)
    policy.terminal(demo.window)
    assert tick(demo)["cursor"] == 1
    action(demo, "advance")
    second = create_window(demo.window.policy, demo.budget, demo.champion.pk, demo.window.ends_at, demo.now)
    demo.adapter.register_next.return_value = second
    row = tick(demo)
    stopping = action(demo, "stop", key="stop")
    assert "sealing" in stopping["wait_reason"]
    assert stopping["window_id"] == str(second.public_id)

    # B4 can request training and gate feedback from earlier sealed windows after Stop commits.
    second.status = "sealed"
    second.sealed_at = demo.now
    second.verification = {"confirmed_harm": True, "confirmed_at": demo.now.isoformat()}
    second.save()
    event = test_automation.claimed(demo, "evaluate-window", second.public_id)
    assert not policy.evaluate(event, second)
    requests = list(demo.window.label_requests.filter(status="pending"))
    assert requests
    assert action(demo, "stop", version=row["version"], key="stop") == stopping
    demo.publish.reset_mock()
    scan_replays()
    demo.publish.assert_called_once_with(row["id"])
    reconcile_replay(row["id"])
    assert tick(demo)["state"] == "stopping"
    for request in requests:
        request.refresh_from_db()
        assert request.status == "cancelled"
        assert request.ledger_entries.filter(entry_type="release").count() == 1
    demo.budget.refresh_from_db()
    assert demo.budget.train_held == demo.budget.gate_held == 0
    demo.adapter.deliver_feedback.assert_not_called()
    policy.terminal(second)
    assert tick(demo)["state"] == "stopped"
    assert tick(demo)["cursor"] == 2


def test_earlier_request_and_expiration(demo):
    start_window(demo)
    policy.terminal(demo.window)
    assert tick(demo)["cursor"] == 1
    action(demo, "advance")
    second = create_window(demo.window.policy, demo.budget, demo.champion.pk, demo.window.ends_at, demo.now)
    demo.adapter.register_next.return_value = second
    tick(demo)
    request = request_labels(demo)
    policy.terminal(second)
    assert tick(demo)["cursor"] == 1
    demo.adapter.deliver_feedback.assert_called_once()
    request.expires_at = timezone.now() - timedelta(seconds=1)
    request.save()
    assert tick(demo)["cursor"] == 2
    request.refresh_from_db()
    assert request.status == "expired"


@pytest.mark.django_db(transaction=True)
def test_evaluator_runs_outside_lock_and_recovers_lost_claim(demo):
    start_window(demo)
    event = test_automation.claimed(demo, "evaluate-window", demo.window.public_id)
    assert not policy.evaluate(event, demo.window)
    request = demo.window.label_requests.get()
    ReplaySession.objects.update(feedback_until=timezone.now() + timedelta(minutes=2))
    assert tick(demo)["deadline_at"] == request.expires_at.isoformat()
    demo.adapter.deliver_feedback.assert_not_called()
    ReplaySession.objects.update(feedback_until=timezone.now())

    def deliver(session):
        assert not connection.in_atomic_block
        reconcile_replay(str(session.public_id))
        for item in request.items.all():
            submit_feedback(request, item.public_id, "0", str(item.public_id))

    demo.adapter.deliver_feedback.side_effect = deliver
    tick(demo)
    tick(demo)
    demo.adapter.deliver_feedback.assert_called_once()
    demo.budget.refresh_from_db()
    assert demo.budget.verify_held == 0 and demo.budget.verify_used == request.requested_count
    assert policy.evaluate(event, demo.window)
    assert tick(demo)["cursor"] == 1


def test_stop_during_feedback_and_late_error(demo):
    start_window(demo)
    request = request_labels(demo)

    def deliver(session):
        stopping = action(demo, "stop")
        assert "Evaluator" in stopping["wait_reason"]
        request.refresh_from_db()
        assert request.status == "cancelled"
        policy.terminal(demo.window)
        assert tick(demo)["state"] == "stopping"
        raise ValueError("private detail")

    demo.adapter.deliver_feedback.side_effect = deliver
    result = tick(demo)
    assert result["state"] == "stopping" and result["error"] is None
    assert tick(demo)["state"] == "stopped"


def test_stop_recovers_after_evaluator_worker_loss(demo):
    start_window(demo)
    request = request_labels(demo)
    until = timezone.now() + timedelta(minutes=2)
    ReplaySession.objects.update(feedback_until=until)
    policy.terminal(demo.window)
    assert action(demo, "stop")["deadline_at"] == until.isoformat()
    assert tick(demo)["state"] == "stopping"
    request.refresh_from_db()
    assert request.status == "cancelled"
    ReplaySession.objects.update(feedback_until=timezone.now())
    result = tick(demo)
    assert result["state"] == "stopped" and not result["wait_reason"] and not result["deadline_at"]
    demo.adapter.deliver_feedback.assert_not_called()


def test_policy_replacement_after_maintenance_prevents_next_window(demo):
    create(demo, mode="continuous")
    action(demo, "start")
    tick(demo)
    run = test_automation.make_candidate(demo, demo.project.active_deployment)
    run.state = "verifying_cutover"
    run.unhealthy_since = demo.now
    run.save()
    policy.terminal(demo.window)
    assert tick(demo)["deadline_at"] == (demo.now + timedelta(seconds=120)).isoformat()
    demo.window.policy.is_active = False
    demo.window.policy.save()
    run.state = "applied"
    run.save()
    result = tick(demo)
    assert result["state"] == "failed" and result["cursor"] == 1
    demo.adapter.register_next.assert_called_once()


def test_revoked_replay_permission_blocks_new_work(demo):
    create(demo)
    action(demo, "advance")
    demo.project.owner.user_permissions.clear()
    reconcile_replay(str(ReplaySession.objects.get().public_id))
    assert ReplaySession.objects.get().state == "failed"
    demo.adapter.register_next.assert_not_called()


def test_maintenance_and_cleanup_block_stop(demo):
    start_window(demo)
    decision = policy.record(demo.window, "retrain", "fixture")
    run = MaintenanceRun.objects.create(
        project=demo.project,
        decision=decision,
        expected_champion=demo.champion,
        deadline_at=demo.budget.deadline_at,
    )
    policy.terminal(demo.window)
    row = action(demo, "stop")
    assert row["run_id"] == str(run.public_id) and row["cursor"] == 0
    assert run.state in row["wait_reason"]
    assert row["deadline_at"] == run.deadline_at.isoformat()
    assert tick(demo)["state"] == "stopping"
    run.state = "held"
    run.save()
    event = enqueue(demo.project.pk, "cleanup-maintenance", run.public_id)
    assert "cleanup" in tick(demo)["wait_reason"]
    event.completed_at = timezone.now()
    event.save()
    assert tick(demo)["state"] == "stopped"


@pytest.mark.parametrize("change", ["champion", "policy", "budget", "manifest"])
def test_changed_pins_prevent_admission(demo, change):
    create(demo)
    action(demo, "advance")
    if change == "champion":
        demo.project.active_deployment = None
        demo.project.save()
    elif change == "policy":
        demo.window.policy.is_active = False
        demo.window.policy.save()
    elif change == "budget":
        demo.budget.deadline_at = timezone.now()
        demo.budget.save()
    else:
        demo.bundle["checksum"] = "f" * 64
    assert tick(demo)["state"] == "failed"
    demo.adapter.register_next.assert_not_called()


def test_transient_restart_and_bad_registration_rollback(demo):
    create(demo)
    action(demo, "advance")

    def broken(session):
        create_window(session.policy, session.budget, demo.champion.pk, demo.window.ends_at, demo.now)
        raise ValueError("private detail")

    demo.adapter.register_next.side_effect = OSError("private detail")
    assert "Retrying" in tick(demo)["wait_reason"]
    demo.adapter.register_next.side_effect = broken
    result = tick(demo)
    assert result["state"] == "failed" and "private detail" not in str(result)
    assert demo.project.evidence_windows.count() == 1


@pytest.mark.django_db(transaction=True)
def test_postgres_concurrent_controls_and_workers(demo):
    if connection.vendor != "postgresql":
        pytest.skip("Requires PostgreSQL row locks")

    def race(operation):
        barrier = Barrier(2)

        def invoke(_):
            close_old_connections()
            try:
                client = APIClient()
                client.force_authenticate(demo.project.owner)
                barrier.wait(timeout=10)
                return operation(client)
            finally:
                close_old_connections()

        with ThreadPoolExecutor(max_workers=2) as pool:
            return list(pool.map(invoke, range(2)))

    assert sorted(race(lambda client: post(client, demo.body).status_code)) == [201, 409]
    session_id = str(ReplaySession.objects.get().public_id)
    assert sorted(race(lambda client: post(client, {"expected_version": 1}, session_id + "/advance/").status_code)) == [
        200,
        409,
    ]
    race(lambda _: reconcile_replay(session_id))
    demo.adapter.register_next.assert_called_once()
    policy.terminal(demo.window)
    race(lambda _: reconcile_replay(session_id))
    session = ReplaySession.objects.get()
    assert session.cursor == 1 and session.state == "paused"

from datetime import timedelta
from smtplib import SMTPServerDisconnected
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from django.core import mail
from django.utils import timezone

from apps.ct import pipeline, publication
from apps.ct.models import EvaluationGate, MaintenanceRun
from apps.ct.tests import test_automation
from apps.ct.tests.test_automation import claimed, make_candidate, setup
from apps.notifications import events
from apps.notifications.delivery import create_notification
from apps.notifications.email import DAILY_LIMIT
from apps.notifications.models import Notification
from apps.notifications.tasks import MAX_ATTEMPTS, send_notification_emails
from apps.observability.models import EventOutbox
from ct_statistics import verdict

case = test_automation.case
LIMITS = {
    "minimum_primary_improvement": .01, "historical_max_primary_loss": .01,
    "historical_max_recall_loss": .03, "historical_max_brier_increase": .01,
}

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def email_enabled(settings):
    settings.NOTIFICATION_EMAIL_ENABLED = True
    settings.WEB_PUBLIC_URL = "https://web.example.test"


def side(primary, recall=.5, brier=.1):
    return {"primary": primary, "recall": recall, "fnr": 1 - recall, "brier": brier}


def result(candidate, champion=.5, **history):
    return {
        "status": "scored", "gate": {"candidate": side(candidate), "champion": side(champion)},
        "historical_holdout": {"candidate": side(.5, **history), "champion": side(.5)},
    }


def gated_run(case, cutover_mode="stop_at_candidate"):
    """A run whose Gate is running, ready for observe_gate."""
    run = make_candidate(case, setup(case))
    policy = run.decision.policy
    policy.config = {
        **policy.config, "gate_limits": LIMITS, "execution_mode": "candidate_only", "cutover_mode": cutover_mode,
    }
    policy.save(update_fields=["config"])
    run.recipe = {**run.recipe, "session_id": "session"}
    run.state = "awaiting_gate"
    run.save(update_fields=["recipe", "state"])
    EvaluationGate.objects.filter(run=run).update(status="running", metric_name="balanced_accuracy")
    run.step_attempts.create(
        step="gate", attempt_number=1, backend="docker", idempotency_key=f"{run.public_id}/gate/1",
        status="running", started_at=timezone.now(),
    )
    return MaintenanceRun.objects.get(pk=run.pk)


def observe(case, run, scored, django_capture_on_commit_callbacks):
    event = claimed(case, "maintenance", run.public_id)
    with patch("apps.ct.gate.inspect_or_dispatch", return_value=("container", scored, "")), \
            django_capture_on_commit_callbacks(execute=True):
        return pipeline.observe_gate(event, run, None)


@pytest.mark.parametrize(("scored", "status"), [
    (result(.52), "PASS"), (result(.505), "FAIL"), (result(.52, recall=.4), "FAIL"), (result(.52, brier=.2), "FAIL"),
    ({"status": "hold", "reason": "insufficient_gate_support"}, "HOLD"),
    ({"status": "error", "reason": "gate_runtime_failed"}, "ERROR"),
])
def test_gate_verdict_reaches_web_and_email_once(case, scored, status, django_capture_on_commit_callbacks):
    run = gated_run(case)
    observe(case, run, scored, django_capture_on_commit_callbacks)
    notification = Notification.objects.get(user=case.project.owner)
    assert notification.title == f"Gate {status}: CT, Candidate v2 vs Champion v1"
    assert notification.metadata["ct_run_id"] == str(run.public_id)

    # A failed Gate also ends the run; that must not become a second message.
    [message] = mail.outbox
    assert message.to == ["ct@example.com"]
    assert message.subject == f"[MLOps PaaS] {notification.title}"
    assert f"https://web.example.test/dashboard/projects/{case.project.public_id}/ct?tab=runs&id={run.public_id}" in message.body
    checks = notification.metadata["email"]["checks"]
    if scored["status"] == "scored":
        assert len(checks) == 4
        assert all(row[-1] == "Pass" for row in checks) == (verdict(scored, LIMITS)[0] == "pass")
        assert "0.5000" in message.body and "balanced_accuracy" in message.body
    else:
        assert not checks and scored["reason"] in message.body
    html = message.alternatives[0][0]
    assert "s3://" not in html + message.body and "X-Amz" not in html

    events.notify_ct_gate_result(MaintenanceRun.objects.get(pk=run.pk))
    assert Notification.objects.count() == 1 and EventOutbox.objects.filter(delivery_kind="email").count() == 1


@pytest.mark.parametrize("delta", [.01, -.01, .03, -.03])
def test_gate_table_agrees_with_the_verdict_at_the_limits(delta):
    for key in ("primary", "recall", "brier"):
        scored = result(.51)
        scored["historical_holdout"]["candidate"][key] += delta
        review = SimpleNamespace(
            metric_name="m", candidate_value=.51, champion_value=.5, historical_result=scored["historical_holdout"],
        )
        rows = events._gate_checks(review, LIMITS)
        assert all(row[-1] == "Pass" for row in rows) == (verdict(scored, LIMITS)[0] == "pass"), (key, delta)


def test_manual_mode_asks_for_approval(case, django_capture_on_commit_callbacks):
    run = gated_run(case, "manual_approval")
    observe(case, run, result(.52), django_capture_on_commit_callbacks)
    assert [message.subject.split(":")[0] for message in mail.outbox] == ["[MLOps PaaS] Gate PASS", "[MLOps PaaS] Approval needed"]


def test_gate_deadline_reports_an_error(case, django_capture_on_commit_callbacks):
    run = gated_run(case)
    run.step_attempts.filter(step="gate").update(started_at=timezone.now() - timedelta(hours=2))
    observe(case, run, None, django_capture_on_commit_callbacks)
    [message] = mail.outbox
    assert "Gate ERROR" in message.subject and "gate_deadline_exceeded" in message.body


def test_champion_change_and_rollback_are_reported(case, django_capture_on_commit_callbacks):
    run = make_candidate(case, setup(case))
    for state, reason, expected in (
        ("applied", "", "Champion updated"), ("rolled_back", "candidate_health_timeout", "Rolled back"),
        ("failed", "rollback_target_unavailable", "Action needed"), ("failed", "ValueError", "Continuous training failed"),
        ("superseded", "expected_champion_changed", None), ("held", "candidate_rejected", None),
        ("rolled_back", "manual_rollback", None),
    ):
        Notification.objects.all().delete()
        mail.outbox.clear()
        with django_capture_on_commit_callbacks(execute=True):
            publication.finish(run, state, reason)
        assert [message.subject for message in mail.outbox] == ([f"[MLOps PaaS] {expected}: CT"] if expected and "Action" not in expected
                                                               else ["[MLOps PaaS] Action needed: CT could not roll back"] if expected else [])


@pytest.mark.parametrize("mode", ["live", "replay"])
def test_only_live_label_requests_ask_the_owner(case, mode, django_capture_on_commit_callbacks):
    from apps.ct import policy
    from apps.ct.models import CTOutboxEvent
    from apps.ct.tests.test_core import seal

    setup(case)
    seal(case)
    config = {**case.window.policy.config, "mode": mode, "window_seconds": 600, "episode": "episode-test", "experiment_id": "x"}
    case.window.policy.config = config
    case.window.policy.save(update_fields=["config"])
    case.window.estimator = {"cbpe_error": .9}
    case.window.save(update_fields=["estimator"])
    event = claimed(case, "evaluate-window", case.window.public_id)
    assert isinstance(event, CTOutboxEvent)
    with patch("apps.ct.policy.decision_enabled", return_value=True), django_capture_on_commit_callbacks(execute=True):
        policy.evaluate(event, case.window)
    assert case.window.label_requests.count() == 1
    assert [message.subject for message in mail.outbox] == (["[MLOps PaaS] Labels needed: CT"] if mode == "live" else [])


def test_a_broken_notification_never_changes_the_ct_outcome(case, django_capture_on_commit_callbacks):
    run = gated_run(case)
    with patch("apps.notifications.email.EventOutbox.objects.create", side_effect=RuntimeError):
        assert observe(case, run, result(.52), django_capture_on_commit_callbacks) is True
    run.refresh_from_db()
    assert run.state == "held" and run.evaluation_gate.status == "pass"
    assert not Notification.objects.exists() and not mail.outbox


def test_smtp_failure_is_retried_later_then_given_up(case, django_capture_on_commit_callbacks):
    run = gated_run(case)
    with patch("django.core.mail.EmailMultiAlternatives.send", side_effect=SMTPServerDisconnected("password is hunter2")):
        observe(case, run, result(.52), django_capture_on_commit_callbacks)
        run.refresh_from_db()
        assert run.state == "held"
        event = EventOutbox.objects.get(delivery_kind="email")
        assert event.published_at is None and event.last_error == "SMTPServerDisconnected"
        assert event.available_at > timezone.now() + timedelta(seconds=50)
        send_notification_emails()  # not due yet
        event.refresh_from_db()
        assert event.attempts == 1
        EventOutbox.objects.filter(pk=event.pk).update(attempts=MAX_ATTEMPTS - 1, available_at=timezone.now())
        send_notification_emails()
        event.refresh_from_db()
        assert event.published_at and event.last_error == "gave up: SMTPServerDisconnected"
    # Before giving up, recovery delivers the same email.
    EventOutbox.objects.filter(pk=event.pk).update(attempts=1, available_at=timezone.now(), published_at=None)
    send_notification_emails()
    assert len(mail.outbox) == 1


def test_owner_choice_limit_and_flag(case, settings, client):
    from rest_framework.test import APIClient

    owner = case.project.owner
    api = APIClient()
    api.force_authenticate(owner)
    assert api.get("/api/auth/profile/").data["project_emails_enabled"] is True

    def notify(title="x"):
        return create_notification(owner, title=title, message="m", email=True)

    def queued():
        return EventOutbox.objects.filter(delivery_kind="email").count()

    # Opting out after the event was queued still stops the email.
    notify()
    assert api.put("/api/auth/profile/", {"project_emails_enabled": False}, format="json").status_code == 200
    send_notification_emails()
    assert not mail.outbox and EventOutbox.objects.get().published_at
    owner.refresh_from_db()
    assert notify() and queued() == 1

    owner.project_emails_enabled = True
    owner.save(update_fields=["project_emails_enabled"])
    for _ in range(DAILY_LIMIT + 3):
        assert notify()
    assert queued() == DAILY_LIMIT

    EventOutbox.objects.all().delete()
    settings.NOTIFICATION_EMAIL_ENABLED = False
    assert notify() and not queued()


def test_otp_email_ignores_the_owner_choice(case):
    from apps.auth.otp.email import send_otp_email

    case.project.owner.project_emails_enabled = False
    case.project.owner.save(update_fields=["project_emails_enabled"])
    send_otp_email(email=case.project.owner.email, purpose="password_reset", code="123456", ttl_seconds=600, max_attempts=5)
    assert len(mail.outbox) == 1


def test_email_escapes_the_project_name(case, django_capture_on_commit_callbacks):
    with django_capture_on_commit_callbacks(execute=True):
        create_notification(case.project.owner, title="Bad\nBcc: x@y.z <script>", message="<b>m</b>", email=True)
    [message] = mail.outbox
    assert "\n" not in message.subject and message.to == ["ct@example.com"]
    assert "<script>" not in message.alternatives[0][0] and "<b>m" not in message.alternatives[0][0]


def test_training_deployment_drift_and_deletion_emails(case, django_capture_on_commit_callbacks):
    from apps.registry.versions.deletion import request_model_version_deletion

    project, owner = case.project, case.project.owner

    def subjects(call, *args):
        mail.outbox.clear()
        with django_capture_on_commit_callbacks(execute=True):
            call(*args)
        return [message.subject.removeprefix("[MLOps PaaS] ") for message in mail.outbox]

    def owned(by_ct):
        return SimpleNamespace(exists=lambda: by_ct)

    def job(by_ct):
        return SimpleNamespace(public_id="job", workspace=SimpleNamespace(public_id="w"), owner=owner, status="failed",
                               project_id=project.pk, project=project, maintenance_runs=owned(by_ct))

    def deployment(by_ct):
        return SimpleNamespace(public_id="d", version=case.champion, status="succeeded", maintenance_runs=owned(by_ct))

    def drift(has_drift=True, ct_managed=False):
        return SimpleNamespace(public_id="r", has_drift=has_drift, drift_score=.4, status="completed",
                               monitor=SimpleNamespace(version=case.champion, ct_managed=ct_managed))

    assert subjects(events.notify_training_result, job(False)) == ["Training Job: job (failed)"]
    assert subjects(events.notify_training_result, job(True)) == []
    assert subjects(events.notify_deployment_result, deployment(False)) == ["Endpoint Deployment: CT (succeeded)"]
    assert subjects(events.notify_deployment_result, deployment(True)) == []
    assert subjects(events.notify_drift_result, drift(has_drift=False)) == []
    assert subjects(events.notify_drift_result, drift(ct_managed=True)) == []
    assert subjects(events.notify_drift_result, drift()) == ["Data Drift Alert: CT"]
    assert subjects(events.notify_drift_result, drift()) == []

    unused = project.versions.create(version="9")
    with patch("apps.registry.versions.tasks.cleanup_model_version.apply_async"):
        assert subjects(request_model_version_deletion, unused) == ["Model Version Deleted: CT v9"]
        assert subjects(request_model_version_deletion, unused) == []
    assert subjects(events.notify_project_deleted, project) == ["Model Project Deleted: CT"]
    # Project cleanup removes notifications by project_id; a retry of this email must still find its content.
    assert Notification.objects.filter(title="Model Project Deleted: CT").exclude(metadata__has_key="project_id").exists()


def test_critical_project_alert_is_emailed_but_platform_alert_is_not(case, client, settings, django_capture_on_commit_callbacks):
    from django.core.cache import cache

    cache.clear()
    case.project.owner.is_staff = True
    case.project.owner.save(update_fields=["is_staff"])

    def alert(name, severity, **labels):
        return {"status": "firing", "fingerprint": name, "annotations": {"summary": name},
                "labels": {"alertname": name, "severity": severity, **labels}}

    project = {"project_id": str(case.project.public_id)}
    with django_capture_on_commit_callbacks(execute=True):
        response = client.post(
            "/internal/webhooks/alerts/",
            {"alerts": [alert("errors", "critical", **project), alert("slow", "warning", **project), alert("PostgresDown", "critical")]},
            content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {settings.CONTROL_PLANE_WEBHOOK_SECRET}",
        )
    assert response.json()["created_notifications"] == 3
    assert [message.subject for message in mail.outbox] == ["[MLOps PaaS] errors"]

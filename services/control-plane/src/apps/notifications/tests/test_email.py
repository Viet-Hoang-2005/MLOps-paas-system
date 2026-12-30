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
from apps.notifications.email import DAILY_LIMIT, send_email
from apps.notifications.models import Notification
from apps.notifications.tasks import MAX_ATTEMPTS, send_notification_emails
from apps.observability.models import EventOutbox
from common import email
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


@pytest.mark.parametrize(("kind", "metadata", "title", "level", "badge", "color"), [
    ("alert", {"event_key": "approval:1", "status": "approval_needed"}, "Continuous Training: CT", "warning", "APPROVAL NEEDED", "#b45309"),
    ("alert", {"event_key": "labels:1:verify", "status": "labels_needed"}, "Continuous Training: CT", "warning", "LABELS NEEDED", "#b45309"),
    ("alert", {"event_key": "run:1", "status": "applied"}, "Continuous Training: CT", "success", "APPLIED", "#15803d"),
    ("alert", {"event_key": "run:2", "status": "rolled_back"}, "Continuous Training: CT", "error", "ROLLED BACK", "#b91c1c"),
    ("alert", {"event_key": "run:3", "status": "rollback_failed"}, "Continuous Training: CT", "error", "ACTION NEEDED", "#b91c1c"),
    ("alert", {"event_key": "run:4", "status": "failed"}, "Continuous Training: CT", "error", "FAILED", "#b91c1c"),
    ("alert", {"event_key": "run:5", "status": "expired"}, "Continuous Training: CT", "error", "EXPIRED", "#b91c1c"),
    ("alert", {"event_key": "run:6"}, "Other", "info", "ALERT", "#1d4ed8"),
    ("alert", {"severity": "critical"}, "errors", "error", "CRITICAL ALERT", "#b91c1c"),
    ("training", {"status": "completed"}, "Training", "success", "COMPLETED", "#15803d"),
    ("training", {"status": "cancelled"}, "Training", "warning", "CANCELLED", "#b45309"),
    ("training", {"status": "failed"}, "Training", "error", "FAILED", "#b91c1c"),
    ("training", {}, "Training", "success", "TRAINING", "#15803d"),
    ("deployment", {"status": "succeeded"}, "Deploy", "success", "SUCCEEDED", "#15803d"),
    ("deployment", {"status": "failed"}, "Deploy", "error", "FAILED", "#b91c1c"),
    ("deployment", {}, "Deploy", "success", "DEPLOYMENT", "#15803d"),
    ("drift", {"status": "drift_detected", "has_drift": True}, "Drift", "warning", "DRIFT DETECTED", "#b45309"),
    ("drift", {"status": "healthy", "has_drift": False}, "Drift", "success", "HEALTHY", "#15803d"),
    ("drift", {"has_drift": True}, "Drift", "warning", "DRIFT DETECTED", "#b45309"),
    ("drift", {}, "Drift", "warning", "DATA DRIFT", "#b45309"),
    ("project", {"action": "version_deleted", "status": "deleted"}, "Version", "warning", "DELETED", "#b45309"),
    ("project", {"action": "deleted", "status": "deleted"}, "Project", "warning", "DELETED", "#b45309"),
    ("system", {}, "System", "info", "SYSTEM", "#1d4ed8"),
])
def test_project_card(case, kind, metadata, title, level, badge, color):
    name = '<img src=x> & "test"'
    send_email(Notification(user=case.project.owner, type=kind, level=level, metadata=metadata,
                            title=f"{title} {name}", message=name, link="/dashboard/projects"))
    [message] = mail.outbox
    html = message.alternatives[0][0]
    assert name in message.body and name not in html
    assert "&lt;img src=x&gt; &amp; &quot;test&quot;" in html
    assert "Project Notification" in html and ">ML</span>" in html and ">life</span>" in html
    assert badge in html and f"color:{color};" in html
    assert "Open in MLOps PaaS" in html and "Settings &gt; Preferences" in html
    assert "1px dashed" not in html


def test_otp_and_project_use_shared_card(case):
    from apps.auth.otp.email import send_otp_email

    owner = case.project.owner
    with patch.object(email, "render_card", wraps=email.render_card) as render:
        send_otp_email(email=owner.email, purpose="registration", code="123456", ttl_seconds=600, max_attempts=5)
        send_email(Notification(user=owner, title="Update", message="Ready"))
    assert [call.kwargs["header"] for call in render.call_args_list] == ["Security Verification", "Project Notification"]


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
    run_name = f"maintenance-{str(run.public_id)[:8]}"
    assert notification.title == (
        f"Continuous Training: CT · Evaluation Gate · job · {run_name} ({status.capitalize()})"
    )
    assert notification.metadata["status"] == f"gate_{status.lower()}"
    assert notification.metadata["ct_run_id"] == str(run.public_id)

    # A failed Gate also ends the run; that must not become a second message.
    [message] = mail.outbox
    assert message.to == ["ct@example.com"]
    assert message.subject == f"[MLOps PaaS] {notification.title}"
    assert f"https://web.example.test/dashboard/projects/{case.project.public_id}/ct?tab=runs&id={run.public_id}" in message.body
    checks = notification.metadata["email"]["checks"]
    if scored["status"] == "scored":
        assert len(checks) == 4
        _, reason = verdict(scored, LIMITS)
        assert [row[-1] for row in checks] == ["Fail" if reason == key else "Pass" for key in LIMITS]
        assert "0.5000" in message.body and "balanced_accuracy" in message.body
    else:
        assert not checks and scored["reason"] in message.body
    html = message.alternatives[0][0]
    color = {"PASS": "#15803d", "FAIL": "#b45309", "HOLD": "#b45309", "ERROR": "#b91c1c"}[status]
    badge = {"PASS": "GATE PASS", "FAIL": "GATE FAIL", "HOLD": "GATE HOLD", "ERROR": "GATE ERROR"}[status]
    assert badge in html and f"color:{color};" in html
    assert ("1px dashed" in html) == bool(checks)
    assert html.index(">Project</td>") < html.index("Open in MLOps PaaS")
    if checks:
        assert html.count("<th ") == 6
        for header in ("Condition", "Champion", "Candidate", "Difference", "Limit", "Result"):
            assert f">{header}</th>" in html
        for row in checks:
            for value in row:
                assert f">{value}</td>" in html
    assert "s3://" not in html + message.body and "X-Amz" not in html

    events.notify_ct_gate_result(MaintenanceRun.objects.get(pk=run.pk))
    assert Notification.objects.count() == 1 and EventOutbox.objects.filter(delivery_kind="email").count() == 1


@pytest.mark.parametrize("offset", [-.000001, 0, .000001])
def test_gate_table_agrees_with_the_verdict_at_the_limits(offset):
    scored = result(.51 + offset, recall=.47 + offset, brier=.11 - offset)
    history = scored["historical_holdout"]
    history["candidate"]["primary"] = .49 + offset
    review = SimpleNamespace(
        metric_name="m", candidate_value=.51 + offset, champion_value=.5, historical_result=history,
    )
    rows = events._gate_checks(review, LIMITS)
    expected = "Fail" if offset < 0 else "Pass"
    assert rows[0][-1] == expected
    assert rows[1][-1] == expected
    assert rows[2][-1] == expected
    assert rows[3][-1] == expected
    if offset < 0:
        for row in rows:
            assert float(row[3]) != float(row[4].split()[-1])


def test_manual_mode_asks_for_approval(case, django_capture_on_commit_callbacks):
    run = gated_run(case, "manual_approval")
    observe(case, run, result(.52), django_capture_on_commit_callbacks)
    assert [m.endswith("(Pass)") for m in [message.subject for message in mail.outbox]] == [True, False]
    assert [m.endswith("(Approval needed)") for m in [message.subject for message in mail.outbox]] == [False, True]


def test_gate_deadline_reports_an_error(case, django_capture_on_commit_callbacks):
    run = gated_run(case)
    run.step_attempts.filter(step="gate").update(started_at=timezone.now() - timedelta(hours=2))
    observe(case, run, None, django_capture_on_commit_callbacks)
    [message] = mail.outbox
    assert "(Error)" in message.subject and "gate_deadline_exceeded" in message.body


@pytest.mark.parametrize(("state", "reason", "previous", "candidate"), [
    ("applied", "", "Previous Champion", "Champion"),
    ("rolled_back", "candidate_health_timeout", "Restored Champion", "Failed Candidate"),
    ("failed", "rollback_target_unavailable", "Unavailable Champion", "Unhealthy Candidate"),
])
def test_cutover_facts(case, django_capture_on_commit_callbacks, state, reason, previous, candidate):
    run = make_candidate(case, setup(case))
    run.display_name = "Nightly Cutover"
    run.save(update_fields=["display_name"])
    with django_capture_on_commit_callbacks(execute=True):
        publication.finish(run, state, reason)
    facts = [[previous, "version 1"], [candidate, "version 2"]]
    notification = Notification.objects.get()
    assert notification.metadata["email"]["facts"][1] == ["Maintenance Run", "Nightly Cutover"]
    assert notification.metadata["email"]["facts"][3:] == facts
    assert "Nightly Cutover" in notification.message
    [message] = mail.outbox
    assert "Maintenance Run: Nightly Cutover" in message.body.splitlines()
    for label, version in facts:
        assert version in notification.message.lower()
        assert f"{label}: {version}" in message.body.splitlines()


def test_champion_change_and_rollback_are_reported(case, django_capture_on_commit_callbacks):
    run = make_candidate(case, setup(case))
    run_name = f"maintenance-{str(run.public_id)[:8]}"
    for state, reason, expected in (
        ("applied", "", f"Continuous Training: CT · Champion v2 · job · {run_name} (Applied)"),
        ("rolled_back", "candidate_health_timeout", f"Continuous Training: CT · Champion v1 · job · {run_name} (Rolled back)"),
        ("failed", "rollback_target_unavailable", f"Continuous Training: CT · Rollback · job · {run_name} (Action needed)"),
        ("failed", "ValueError", f"Continuous Training: CT · Run · job · {run_name} (Failed)"),
        ("superseded", "expected_champion_changed", None),
        ("held", "candidate_rejected", None),
        ("rolled_back", "manual_rollback", None),
    ):
        Notification.objects.all().delete()
        mail.outbox.clear()
        with django_capture_on_commit_callbacks(execute=True):
            publication.finish(run, state, reason)
            publication.finish(run, state, reason)
        assert Notification.objects.count() == int(bool(expected))
        assert [message.subject for message in mail.outbox] == ([f"[MLOps PaaS] {expected}"] if expected else [])


@pytest.mark.parametrize(("mode", "cancelled"), [("live", False), ("replay", False), ("live", True)])
def test_only_live_label_requests_ask_the_owner(case, mode, cancelled, django_capture_on_commit_callbacks):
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
        if cancelled:
            case.window.label_requests.update(status="cancelled")
    assert case.window.label_requests.count() == 1
    assert [message.subject for message in mail.outbox] == (["[MLOps PaaS] Continuous Training: CT · Labels (Needed)"] if mode == "live" and not cancelled else [])
    if cancelled:
        assert EventOutbox.objects.get(delivery_kind="email").published_at


def test_a_broken_notification_never_changes_the_ct_outcome(case, django_capture_on_commit_callbacks):
    run = gated_run(case)
    with patch("apps.notifications.email.EventOutbox.objects.get_or_create", side_effect=RuntimeError):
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


@pytest.mark.parametrize("kind", ["training", "deployment", "drift", "version", "project"])
def test_project_email_facts(case, kind):
    not_ct = SimpleNamespace(exists=lambda: False)
    if kind == "training":
        events.notify_training_result(SimpleNamespace(
            public_id="12345678-abcd-ef01-2345-6789abcdef01",
            display_name="BAF-MLP Fold 1",
            workspace=SimpleNamespace(public_id="abcdef01-2345-6789-abcd-ef0123456789", display_name="BAF Workspace"),
            owner=case.project.owner,
            status="completed",
            model_flavor="sklearn",
            project_id=None,
            maintenance_runs=not_ct,
        ))
        expected = [
            ["Project", "Not assigned"],
            ["Workspace", "BAF Workspace"],
            ["Training Job", "BAF-MLP Fold 1"],
            ["Model type", "sklearn"],
            ["Status", "completed"],
        ]
    elif kind == "deployment":
        events.notify_deployment_result(SimpleNamespace(
            public_id="d1234567-abcd-ef01-2345-6789abcdef01",
            display_name="Prod Canary",
            version=case.champion,
            status="succeeded",
            maintenance_runs=not_ct,
        ))
        expected = [["Project", "CT"], ["Deployment", "Prod Canary"], ["Version", "1"], ["Status", "succeeded"]]
    elif kind == "drift":
        events.notify_drift_result(SimpleNamespace(
            public_id="a1234567-abcd-ef01-2345-6789abcdef01",
            display_name="",
            has_drift=True,
            drift_score=0.4,
            monitor=SimpleNamespace(
                public_id="b1234567-abcd-ef01-2345-6789abcdef01",
                display_name="Daily Monitor",
                version=case.champion,
                ct_managed=False,
            ),
        ))
        expected = [
            ["Project", "CT"],
            ["Monitor", "Daily Monitor"],
            ["Drift Run", "drift-a1234567"],
            ["Version", "1"],
            ["Drift score", "0.4"],
        ]
    elif kind == "version":
        events.notify_version_deleted(case.champion)
        expected = [["Project", "CT"], ["Version", "1"]]
    else:
        events.notify_project_deleted(case.project)
        expected = [["Project", "CT"], ["Requested at", f"{timezone.now():%Y-%m-%d %H:%M} UTC"]]
    notification = Notification.objects.get()
    assert notification.metadata["email"]["facts"] == expected
    if kind == "training":
        assert notification.title == "Training Job: BAF-MLP Fold 1 (Completed)"
        assert notification.message == "Training job 'BAF-MLP Fold 1' in workspace 'BAF Workspace' finished with status 'completed'."
    send_email(notification)
    [message] = mail.outbox
    html = message.alternatives[0][0]
    assert all(f"{name}: {value}" in message.body and f">{value}</td>" in html for name, value in expected)
    assert html.index(f">{expected[-1][1]}</td>") < html.index("Open in MLOps PaaS")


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
        return SimpleNamespace(
            public_id="12345678-0000-0000-0000-000000000000",
            display_name="",
            workspace=SimpleNamespace(public_id="abcdef01-0000-0000-0000-000000000000", display_name=""),
            owner=owner,
            status="failed",
            model_flavor="sklearn",
            project_id=project.pk,
            project=project,
            maintenance_runs=owned(by_ct),
        )

    def deployment(by_ct):
        return SimpleNamespace(
            public_id="d1234567-0000-0000-0000-000000000000",
            display_name="",
            version=case.champion,
            status="succeeded",
            maintenance_runs=owned(by_ct),
        )

    def drift(has_drift=True, ct_managed=False):
        return SimpleNamespace(
            public_id="a1234567-0000-0000-0000-000000000000",
            display_name="",
            has_drift=has_drift,
            drift_score=.4,
            status="completed",
            monitor=SimpleNamespace(
                public_id="b1234567-0000-0000-0000-000000000000",
                display_name="",
                version=case.champion,
                ct_managed=ct_managed,
            ),
        )

    assert subjects(events.notify_training_result, job(False)) == ["Training Job: training-12345678 (Failed)"]
    assert subjects(events.notify_training_result, job(True)) == []
    assert "email" not in Notification.objects.first().metadata
    assert subjects(events.notify_deployment_result, deployment(False)) == ["Endpoint Deployment: CT · deploy-d1234567 (Succeeded)"]
    assert subjects(events.notify_deployment_result, deployment(True)) == []
    assert "email" not in Notification.objects.first().metadata
    assert subjects(events.notify_drift_result, drift(has_drift=False)) == []
    assert subjects(events.notify_drift_result, drift(ct_managed=True)) == []
    owner.project_emails_enabled = False
    assert subjects(events.notify_drift_result, drift()) == []
    owner.project_emails_enabled = True
    assert subjects(events.notify_drift_result, drift()) == ["Drift Monitoring: CT · monitor-b1234567 · job · drift-a1234567 (Drift detected)"]
    Notification.objects.filter(type=Notification.Type.DRIFT).delete()
    assert subjects(events.notify_drift_result, drift()) == []
    midnight = (timezone.now() + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    with patch("django.utils.timezone.now", return_value=midnight):
        assert subjects(events.notify_drift_result, drift()) == ["Drift Monitoring: CT · monitor-b1234567 · job · drift-a1234567 (Drift detected)"]

    unused = project.versions.create(version="9")
    with patch("apps.registry.versions.tasks.cleanup_model_version.apply_async"):
        assert subjects(request_model_version_deletion, unused) == ["Model Version: CT · v9 (Deleted)"]
        assert subjects(request_model_version_deletion, unused) == []
    assert subjects(events.notify_project_deleted, project) == ["Model Project: CT (Deleted)"]
    # Project cleanup removes notifications by project_id; a retry of this email must still find its content.
    assert Notification.objects.filter(title="Model Project: CT (Deleted)").exclude(metadata__has_key="project_id").exists()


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
    assert not Notification.objects.exclude(title="errors").filter(metadata__has_key="email").exists()
    assert Notification.objects.get(title="errors").metadata["email"]["facts"] == [
        ["Project", "CT"], ["Severity", "critical"], ["Alert", "errors"],
    ]


def test_owner_lookup_failure_preserves_version_deletion(case):
    from django.db import DatabaseError, transaction

    from apps.registry.versions.deletion import request_model_version_deletion

    version = case.project.versions.create(version="9")

    def broken_lookup(project):
        transaction.set_rollback(True)
        raise DatabaseError

    with patch.object(type(case.project), "owner", property(broken_lookup)):
        request_model_version_deletion(version)
    version.refresh_from_db()
    assert version.deletion_requested
    assert not Notification.objects.exists()


def test_single_sender_leases_one_and_requeues_backlog(case):
    for i in range(6):
        create_notification(case.project.owner, title=str(i), message="m", email=True)
    emails = EventOutbox.objects.filter(delivery_kind="email")
    leases = []

    def slow_send(notification):
        locked = emails.filter(locked_until__isnull=False)
        leases.append(list(locked.values_list("locked_until", flat=True)))
        if len(leases) == 1:
            send_notification_emails()
            assert emails.filter(attempts=0).count() == 5

    with patch("apps.notifications.tasks.send_email", slow_send), patch.object(send_notification_emails, "delay") as queue:
        send_notification_emails()
    assert [len(batch) for batch in leases] == [1, 1, 1]
    assert 0 < send_notification_emails.time_limit < (leases[0][0] - timezone.now()).total_seconds()
    assert emails.filter(published_at__isnull=False).count() == 3
    queue.assert_called_once_with()
    send_notification_emails()
    assert len(mail.outbox) == 3


@pytest.mark.parametrize("change", [{"state": "held"}, {"recipe": {"approval": {"owner_id": "owner"}}}])
def test_stale_approval_is_completed_without_sending(case, change):
    run = make_candidate(case, setup(case))
    events.notify_ct_approval_needed(run)
    MaintenanceRun.objects.filter(pk=run.pk).update(**change)
    send_notification_emails()
    assert not mail.outbox
    assert EventOutbox.objects.get(delivery_kind="email").published_at


def test_inactive_project_only_gets_deletion_receipt(case):
    events.notify_version_deleted(case.champion)
    case.project.is_active = False
    case.project.save(update_fields=["is_active"])
    events.notify_project_deleted(case.project)
    send_notification_emails()
    assert [m.subject for m in mail.outbox] == ["[MLOps PaaS] Model Project: CT (Deleted)"]
    assert EventOutbox.objects.filter(delivery_kind="email", published_at__isnull=False).count() == 2


def test_repeat_project_delete_has_one_receipt(case, django_capture_on_commit_callbacks):
    from rest_framework.test import APIClient

    api = APIClient()
    api.force_authenticate(case.project.owner)
    with patch("apps.catalog.projects.deletion._enqueue"), django_capture_on_commit_callbacks(execute=True):
        for _ in range(2):
            assert api.delete(f"/api/projects/{case.project.public_id}/").status_code == 202
    assert Notification.objects.count() == len(mail.outbox) == 1


def test_local_ct_staging_stays_on_web(case, django_capture_on_commit_callbacks):
    with patch("apps.deployment.serving.rollout_tasks.invalidate_model_server_cache"), \
            patch("apps.deployment.serving.rollout_tasks.append_deployment_log"), \
            django_capture_on_commit_callbacks(execute=True):
        run = make_candidate(case, setup(case))
    assert Notification.objects.get().metadata["deployment_id"] == str(run.deployment.public_id)
    assert not mail.outbox

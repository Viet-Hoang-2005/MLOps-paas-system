"""Project emails: the same content as the web notification, queued in the outbox and sent through SMTP."""

import logging
from datetime import UTC, timedelta
from html import escape

from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.db import transaction
from django.utils import timezone

from apps.observability.models import EventOutbox
from common import email as email_card

logger = logging.getLogger(__name__)
# Project emails share one Gmail account with OTP codes, which have no limit here.
DAILY_LIMIT = 50
LEVEL_COLORS = {
    "info": ("#1d4ed8", "#eff6ff", "#bfdbfe"),
    "success": ("#15803d", "#f0fdf4", "#bbf7d0"),
    "warning": ("#b45309", "#fffbeb", "#fde68a"),
    "error": ("#b91c1c", "#fef2f2", "#fecaca"),
}
BADGES = {
    "approval": "APPROVAL NEEDED",
    "labels": "LABELS NEEDED",
    "version_deleted": "VERSION DELETED",
    "deleted": "PROJECT DELETED",
    "critical": "CRITICAL ALERT",
}
GATE_BADGES = (
    ("Gate PASS:", "GATE PASSED"),
    ("Gate FAIL:", "GATE FAILED"),
    ("Gate HOLD:", "GATE HOLD"),
    ("Gate ERROR:", "GATE ERROR"),
)
RUN_BADGES = (
    ("Champion updated:", "CHAMPION UPDATED"),
    ("Rolled back:", "ROLLBACK COMPLETED"),
    ("Action needed:", "ROLLBACK FAILED"),
    ("Continuous training failed:", "CT RUN FAILED"),
    ("Continuous training expired:", "CT RUN EXPIRED"),
)


def _badge(notification):
    metadata = notification.metadata or {}
    event = metadata.get("event_key", "").partition(":")[0]
    kind = event or metadata.get("action") or metadata.get("severity")
    status = str(metadata.get("status") or "").strip().upper()

    if notification.type == notification.Type.TRAINING and status:
        return f"TRAINING {status}"
    if notification.type == notification.Type.DEPLOYMENT and status:
        return f"DEPLOYMENT {status}"
    if notification.type == notification.Type.DRIFT and metadata.get("has_drift"):
        return "DATA DRIFT DETECTED"
    if event == "gate":
        for prefix, label in GATE_BADGES:
            if notification.title.startswith(prefix):
                return label
        return "GATE RESULT"
    if event == "run":
        for prefix, label in RUN_BADGES:
            if notification.title.startswith(prefix):
                return label
        return "CONTINUOUS TRAINING"
    return BADGES.get(kind, notification.get_type_display().upper())


def queue_email(notification):
    """Queue one email in the caller's transaction, so it exists exactly when the notification does."""
    user = notification.user
    if not settings.NOTIFICATION_EMAIL_ENABLED or not user.project_emails_enabled:
        return
    recipient = str(user.public_id)
    # shortcut: concurrent projects may exceed 20 by a few, serialize per user if the cap becomes strict.
    now = timezone.now()
    recent = EventOutbox.objects.filter(
        delivery_kind="email", destination=recipient, created_at__gt=now - timedelta(days=1),
    ).count()
    if recent >= DAILY_LIMIT:
        logger.warning("Daily project email limit reached; the notification stays on the web only.")
        return
    key = f"email:{notification.public_id}"
    if notification.type == notification.Type.DRIFT:
        key = f"email:drift:{notification.metadata['project_id']}:{now.astimezone(UTC).date()}"
    _, created = EventOutbox.objects.get_or_create(
        idempotency_key=key,
        defaults={
            "delivery_kind": "email", "destination": recipient, "aggregate_type": "notification",
            "aggregate_id": notification.public_id, "event_type": "notification.email",
        },
    )
    if not created:
        return
    from apps.notifications.tasks import send_notification_emails

    transaction.on_commit(send_notification_emails.delay, robust=True)


def send_email(notification):
    details = notification.metadata.get("email", {})
    facts, checks = details.get("facts", []), details.get("checks", [])
    url = f"{settings.WEB_PUBLIC_URL}{notification.link}"
    message = EmailMultiAlternatives(
        # A Project name may contain a newline, which Django refuses in a header.
        subject=" ".join(f"[MLOps PaaS] {notification.title}".split()),
        body=_text(notification, facts, checks, url),
        from_email=email_card.sender_address(),
        to=[notification.user.email],
    )
    message.attach_alternative(_html(notification, facts, checks, url), "text/html")
    message.send(fail_silently=False)


def _text(notification, facts, checks, url):
    lines = [notification.title, "", notification.message, ""]
    lines += [f"{name}: {value}" for name, value in facts]
    if checks:
        lines += ["", "Condition | Champion | Candidate | Difference | Limit | Result"]
        lines += [" | ".join(row) for row in checks]
    return "\n".join([*lines, "", f"Open: {url}", "", _FOOTER, ""])


def _html(notification, facts, checks, url):
    badge = _badge(notification)
    button = (
        f'<a href="{escape(url)}" style="display:inline-block;padding:10px 18px;border-radius:6px;'
        'background-color:#0f172a;color:#ffffff;text-decoration:none;">Open in MLOps PaaS</a>'
    )
    panel = ""
    if checks:
        cell = "padding:8px 2px;border-bottom:1px solid #e2e8f0;text-align:left;overflow-wrap:anywhere;"
        head = "".join(
            f'<th scope="col" style="{cell}width:{width}%;font-size:11px;letter-spacing:-0.02em;">{name}</th>'
            for name, width in (
                ("Condition", 21), ("Champion", 17), ("Candidate", 17), ("Difference", 18), ("Limit", 15), ("Result", 12),
            )
        )
        body = "".join("<tr>" + "".join(f'<td style="{cell}">{escape(value)}</td>' for value in row) + "</tr>" for row in checks)
        panel = (
            '<table width="100%" cellspacing="0" cellpadding="0" '
            'style="table-layout:fixed;border-collapse:collapse;font-size:12px;line-height:1.4;">'
            f"<tr>{head}</tr>{body}</table>"
        )
    return email_card.render_card(
        subject=f"[MLOps PaaS] {notification.title}",
        preheader=notification.message,
        header="Project Notification",
        badge=badge,
        colors=LEVEL_COLORS[notification.level],
        heading=notification.title,
        summary=notification.message,
        panel_html=panel,
        panel_padding="0 8px",
        facts=facts,
        action_html=button,
        footer_html=escape(_FOOTER),
        width=640,
    )


_FOOTER = "You receive this because you own the project. Turn these emails off in Settings > Preferences."

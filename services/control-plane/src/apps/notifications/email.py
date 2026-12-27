"""Project emails: the same content as the web notification, queued in the outbox and sent through SMTP."""

import logging
from datetime import UTC, timedelta
from html import escape

from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.db import transaction
from django.utils import timezone

from apps.auth.otp.email import _sender_address
from apps.observability.models import EventOutbox

logger = logging.getLogger(__name__)
# Project emails share one Gmail account with OTP codes, which have no limit here.
DAILY_LIMIT = 20
LEVEL_COLORS = {"info": "#1d4ed8", "success": "#15803d", "warning": "#b45309", "error": "#b91c1c"}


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
        from_email=_sender_address(),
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
    cell = "padding:8px;border-bottom:1px solid #e2e8f0;text-align:left;"
    fact_rows = "".join(
        f'<tr><td style="{cell}color:#64748b;">{escape(name)}</td><td style="{cell}font-weight:600;">{escape(value)}</td></tr>'
        for name, value in facts
    )
    table = ""
    if checks:
        head = "".join(
            f'<th style="{cell}">{name}</th>'
            for name in ("Condition", "Champion", "Candidate", "Difference", "Limit", "Result")
        )
        body = "".join("<tr>" + "".join(f'<td style="{cell}">{escape(value)}</td>' for value in row) + "</tr>" for row in checks)
        table = (
            '<table width="100%" cellspacing="0" cellpadding="0" style="margin-top:20px;border-collapse:collapse;font-size:13px;">'
            f"<tr>{head}</tr>{body}</table>"
        )
    return f"""<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:24px;background-color:#f1f5f9;font-family:'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a;">
  <div style="max-width:640px;margin:0 auto;background-color:#ffffff;border:1px solid #e2e8f0;border-top:4px solid {LEVEL_COLORS[notification.level]};border-radius:8px;padding:28px;">
    <h1 style="margin:0 0 12px 0;font-size:20px;">{escape(notification.title)}</h1>
    <p style="margin:0 0 20px 0;font-size:15px;line-height:1.6;">{escape(notification.message)}</p>
    <table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;font-size:13px;">{fact_rows}</table>
    {table}
    <p style="margin:24px 0 0 0;"><a href="{escape(url)}" style="display:inline-block;padding:10px 18px;border-radius:6px;background-color:#0f172a;color:#ffffff;text-decoration:none;">Open in MLOps PaaS</a></p>
    <p style="margin:24px 0 0 0;font-size:12px;color:#64748b;">{_FOOTER}</p>
  </div>
</body>
</html>"""


_FOOTER = "You receive this because you own the project. Turn these emails off in Settings > Preferences."

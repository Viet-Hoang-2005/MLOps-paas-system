import logging

from celery import shared_task
from django.utils import timezone

from apps.notifications.email import send_email
from apps.notifications.models import Notification
from apps.observability.models import EventOutbox
from apps.observability.outbox import claim_events, mark_published, reschedule

logger = logging.getLogger(__name__)
MAX_ATTEMPTS = 8


@shared_task(ignore_result=True)
def send_notification_emails():
    """Send queued project emails. A crash after SMTP accepts a message can repeat that one email."""
    for event in claim_events(delivery_kind="email", limit=5, lease_seconds=300):
        notification = Notification.objects.select_related("user").filter(public_id=event.aggregate_id).first()
        # The Project, the notification or the account may be gone, or the owner may have opted out since.
        if notification and notification.user.is_active and notification.user.project_emails_enabled:
            try:
                send_email(notification)
            except Exception as exc:
                error = type(exc).__name__
                logger.warning("Project email attempt %s failed: %s", event.attempts, error)
                if event.attempts < MAX_ATTEMPTS:
                    reschedule(event, error, min(3600, 60 * 2 ** (event.attempts - 1)))
                else:
                    EventOutbox.objects.filter(pk=event.pk).update(
                        published_at=timezone.now(), locked_until=None, last_error=f"gave up: {error}",
                    )
                continue
        mark_published(event)

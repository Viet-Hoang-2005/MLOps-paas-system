import logging

from celery import shared_task
from django.core.cache import cache
from django.db.models import Q
from django.utils import timezone

from apps.notifications.email import send_email
from apps.notifications.models import Notification
from apps.observability.models import EventOutbox
from apps.observability.outbox import claim_events, mark_published, reschedule

logger = logging.getLogger(__name__)
MAX_ATTEMPTS = 8
LEASE_SECONDS = 300
SENDER_LOCK = "notifications:email-sender"


def _still_relevant(notification):
    from apps.catalog.models import ModelProject
    from apps.ct.models import LabelRequest, MaintenanceRun

    if not notification or not notification.user.is_active or not notification.user.project_emails_enabled:
        return False
    metadata = notification.metadata
    # The project deletion receipt carries deleted_project_id and survives cleanup.
    if project_id := metadata.get("project_id"):
        if not ModelProject.objects.filter(public_id=project_id, is_active=True, deletion_state="active").exists():
            return False
    key = metadata.get("event_key", "")
    if key.startswith("approval:"):
        run = MaintenanceRun.objects.filter(public_id=metadata["ct_run_id"], state="awaiting_update").only("recipe").first()
        return run is not None and not run.recipe.get("approval")
    if key.startswith("labels:"):
        # Train and Gate labels may be requested from earlier windows too.
        return LabelRequest.objects.filter(window__project__public_id=project_id, status="pending").exists()
    return True


def _deliver(event):
    notification = Notification.objects.select_related("user").filter(public_id=event.aggregate_id).first()
    if _still_relevant(notification):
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
            return
    mark_published(event)


@shared_task(ignore_result=True, time_limit=60)
def send_notification_emails():
    """Send queued project emails. A crash after SMTP accepts a message can repeat that one email."""
    if not cache.add(SENDER_LOCK, True, timeout=LEASE_SECONDS):
        return
    try:
        for _ in range(3):
            events = claim_events(delivery_kind="email", limit=1, lease_seconds=LEASE_SECONDS)
            if not events:
                return
            _deliver(events[0])
    finally:
        cache.delete(SENDER_LOCK)

    now = timezone.now()
    if EventOutbox.objects.filter(
        Q(locked_until__isnull=True) | Q(locked_until__lte=now),
        delivery_kind="email", published_at__isnull=True, available_at__lte=now,
    ).exists():
        send_notification_emails.delay()

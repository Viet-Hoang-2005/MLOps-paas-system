from django.db import transaction
from django.utils import timezone

from apps.notifications.models import Notification
from apps.notifications.selectors import get_notification_by_public_id


@transaction.atomic
def create_notification(
    user,
    *,
    title: str,
    message: str,
    type: str = Notification.Type.SYSTEM,
    level: str = Notification.Level.INFO,
    link: str = "",
    metadata: dict | None = None,
    email: bool = False,
    email_facts: dict | None = None,
) -> Notification | None:
    """Create a persistent notification for a user, and queue it as an email when `email` is set.

    A Project event that carries `event_key` in its metadata is reported once.
    """
    if project_id := (metadata or {}).get("project_id"):
        from apps.catalog.models import ModelProject

        # Serialize with removal so a late reporter cannot recreate a deleted Project's notifications.
        if not ModelProject.objects.select_for_update(no_key=True).filter(public_id=project_id).exists():
            return None
        event_key = metadata.get("event_key")
        if event_key and Notification.objects.filter(user=user, metadata__event_key=event_key).exists():
            return None
    tenant_id = getattr(user, "tenant_id", "")
    if email and email_facts:
        facts = [[name, str(value)] for name, value in email_facts.items() if value is not None and str(value).strip()]
        metadata = {**(metadata or {}), "email": {"facts": facts}}
    notification = Notification.objects.create(
        user=user,
        tenant_id=tenant_id,
        title=title,
        message=message,
        type=type,
        level=level,
        link=link,
        metadata=metadata or {},
    )
    if email:
        from apps.notifications.email import queue_email

        queue_email(notification)
    return notification


def mark_notification_as_read(user, public_id) -> Notification | None:
    """Mark a specific notification as read."""
    notification = get_notification_by_public_id(user, public_id)
    if notification and not notification.is_read:
        notification.mark_as_read()
    return notification


def mark_all_notifications_as_read(user) -> int:
    """Mark all unread notifications for a user as read."""
    return Notification.objects.filter(user=user, is_read=False).update(
        is_read=True,
        read_at=timezone.now(),
    )


def delete_notification(user, public_id) -> bool:
    """Delete a specific notification."""
    notification = get_notification_by_public_id(user, public_id)
    if notification:
        notification.delete()
        return True
    return False

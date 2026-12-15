from celery import shared_task
from django.conf import settings
from django.db.models import Q
from django.utils import timezone

from . import service
from .models import TERMINAL_STATES, ScoringSession


@shared_task(ignore_result=True, soft_time_limit=3000, time_limit=3300)
def score_session(session_id):
    if settings.SCORING_ENABLED and service.run(session_id) == "retry":
        score_session.apply_async((session_id,), countdown=30)


@shared_task(ignore_result=True)
def scan_scoring():
    """Recover sessions whose worker died: not finished and no live lease."""
    if not settings.SCORING_ENABLED:
        return
    # Replay reconciliation dispatches only the currently authorized window.
    managed = [scope for scope, handler in service.SCOPES.items() if handler.batch_limit]
    idle = ScoringSession.objects.exclude(scope__in=managed).exclude(state__in=TERMINAL_STATES).filter(
        Q(lease_token__isnull=True) | Q(lease_expires_at__lte=timezone.now())
    )
    for session_id in list(idle.order_by("updated_at").values_list("public_id", flat=True)[:50]):
        score_session.delay(str(session_id))

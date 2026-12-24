"""Durable dispatch and recovery for Continuous Training work."""

import uuid
from datetime import timedelta

from botocore.config import Config
from celery import shared_task
from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from apps.ct.evidence import decision_enabled, event_is_current, materialize_period, seal_window
from apps.ct.labeling import enqueue, project_lock, release
from apps.ct.models import CTOutboxEvent, CTServingPeriod, EvidenceWindow, LabelRequest
from infrastructure.storage import S3Storage

LEASE_SECONDS = 180


def due_events(now):
    return CTOutboxEvent.objects.filter(
        project__deletion_state="active", completed_at__isnull=True, available_at__lte=now,
    ).filter(Q(lease_until__isnull=True) | Q(lease_until__lte=now))


@transaction.atomic
def claim(event_id):
    now = timezone.now()
    project_id = due_events(now).filter(pk=event_id).values_list("project_id", flat=True).first()
    if project_id is None:
        return None
    from apps.catalog.models import ModelProject

    project = ModelProject.objects.select_for_update(no_key=True).filter(pk=project_id, deletion_state="active").first()
    if not project:
        return None
    event = due_events(now).select_for_update(skip_locked=True, of=("self",)).filter(pk=event_id).first()
    if not event:
        return None
    event.lease_token = uuid.uuid4()
    event.lease_until = now + timedelta(seconds=LEASE_SECONDS)
    event.attempts += 1
    event.save(update_fields=["lease_token", "lease_until", "attempts"])
    return event


@shared_task(soft_time_limit=90, time_limit=110, ignore_result=True)
def process_ct_event(event_id):
    if not settings.CT_ENABLED or not (event := claim(event_id)):
        return
    error = ""
    try:
        complete = handle_event(event)
    except Exception as exc:
        complete = False
        error = type(exc).__name__
    now = timezone.now()
    CTOutboxEvent.objects.filter(pk=event.pk, lease_token=event.lease_token, lease_until__gt=now).update(
        completed_at=now if complete else None,
        available_at=now + timedelta(seconds=min(300, 2 ** min(event.attempts, 9)) if error else 10),
        lease_token=None, lease_until=None, last_error=error,
    )


def handle_event(event):
    if event.kind == "maintenance":
        from apps.ct.pipeline import advance

        return advance(event)
    if event.kind == "cleanup-maintenance":
        from apps.ct.pipeline import cleanup

        return cleanup(event)
    if event.kind in {"invalidate-cutover", "invalidate-rollback"}:
        from apps.ct.pipeline import invalidate

        return invalidate(event)
    if event.kind == "expire-labels":
        request = LabelRequest.objects.filter(window__project_id=event.project_id, public_id=event.aggregate_id).first()
        if request:
            release(request)
        return True
    window = EvidenceWindow.objects.select_related("project__owner", "policy", "reference_snapshot").filter(
        project_id=event.project_id, public_id=event.aggregate_id,
    ).first()
    if not window:
        return True
    if event.kind == "seal-window":
        storage = S3Storage(client_config=Config(connect_timeout=5, read_timeout=20, retries={"total_max_attempts": 1}))
        return seal_window(event, window, storage, timezone.now())
    if event.kind == "analyze-window":
        return analyze_window(event, window)
    if event.kind == "evaluate-window":
        from apps.ct.policy import evaluate

        return evaluate(event, window)
    raise ValueError("Unknown CT work kind.")


@transaction.atomic
def analyze_window(event, window):
    from apps.drift.models import DriftMonitor
    from apps.drift.runs.lifecycle import request_run

    project = project_lock(window.project_id)
    if project.deletion_state != "active" or not event_is_current(event):
        return True
    window.refresh_from_db()
    stopped = (
        window.policy.config.get("origin") == "self_service" and window.replay_keys is not None
        and not window.replay_sessions.filter(state__in=("running", "pausing", "paused")).exists()
    )
    if stopped and not window.drift_run_id:
        window.drift = {"status": "skipped", "reason": "replay_stopped"}
    elif window.sample_count < window.policy.config["drift_min_samples"]:
        window.drift = {"status": "skipped", "reason": "insufficient_samples"}
    elif not window.drift_run_id:
        monitor, _ = DriftMonitor.objects.get_or_create(
            version_id=window.champion_id, name=f"ct:{window.policy.public_id}", ct_managed=True,
            defaults={"is_active": False, "reference_uri": window.reference_snapshot.manifest_uri, "backend": settings.DRIFT_BACKEND},
        )
        run = request_run(monitor, f"ct:{window.public_id}")
        run.current_data_uri = window.prediction_manifest_uri
        run.save(update_fields=["current_data_uri"])
        window.drift_run = run
        window.save(update_fields=["drift_run", "updated_at"])
        return False
    else:
        run = window.drift_run
        if run.status not in {"completed", "failed", "skipped", "cancelled"}:
            return False
        window.drift = {
            "status": run.status, "run_id": str(run.public_id), "has_drift": run.has_drift,
            "drift_score": run.drift_score, "evidently_version": run.summary.get("evidently_version"),
            "reason": run.status if run.status != "completed" else None,
        }
    window.save(update_fields=["drift", "updated_at"])
    if decision_enabled(window.policy.config):
        enqueue(project.pk, "evaluate-window", window.public_id)
    return True


@shared_task(ignore_result=True)
def scan_ct():
    if not settings.CT_ENABLED:
        return
    now = timezone.now()
    from apps.ctconfig.execution import deactivate_live
    from apps.experiments.entitlements import disabled_projects

    revoked = disabled_projects("live_ct_enabled").filter(
        maintenance_policies__is_active=True, maintenance_policies__config__origin="self_service",
        maintenance_policies__config__mode="live",
    )
    for project in revoked.order_by("pk")[:50]:
        with transaction.atomic():
            locked = project_lock(project.pk)
            if revoked.filter(pk=locked.pk).exists():
                deactivate_live(locked, reason="live_access_revoked")
    periods = CTServingPeriod.objects.filter(
        next_scan_at__lte=now, policy__project__deletion_state="active",
    ).order_by("next_scan_at", "pk").values_list("pk", flat=True)[:20]
    for period_id in list(periods):
        materialize_period(period_id, now)
    for event_id in list(due_events(now).order_by("available_at", "pk").values_list("pk", flat=True)[:50]):
        process_ct_event.delay(event_id)

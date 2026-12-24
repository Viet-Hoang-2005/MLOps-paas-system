"""Authorize private label delivery from a persisted self-service Replay session."""

import re
from dataclasses import dataclass, field
from datetime import timedelta
from uuid import UUID, uuid5

from botocore.exceptions import BotoCoreError, ClientError
from django.conf import settings
from django.db.models import F
from django.utils import timezone

from apps.catalog.models import Dataset
from apps.ct.models import LabelRequest
from apps.scoring.models import ScoringSession
from infrastructure.storage.paths import dataset_prefix
from infrastructure.storage.s3 import S3Storage

from .replay_input import _deliver_request


@dataclass(frozen=True)
class LabelPin:
    project_id: UUID
    session_id: UUID
    revision_id: UUID
    snapshot_id: UUID
    labels_key: str = field(repr=False)
    labels_sha256: str


def build_request(session, pin, request_id, *, label_cutoff=None, eligible_sample_ids=None):
    """Build a grant for the existing HMAC transport from server-owned session pins."""
    project = session.project
    owner = project.owner
    from .scenarios import allowed

    if not allowed(session.project):
        raise ValueError("Invalid session label scope.")
    now = timezone.now()
    prefix = dataset_prefix(owner.tenant_id, project.public_id, pin.snapshot_id)
    key = f"{prefix}private/labels-{pin.labels_sha256}.csv"
    if (
        not (settings.CT_ENABLED and settings.SCORING_ENABLED and settings.RQ1_REPLAY_EVALUATOR_URL
             and settings.RQ1_REPLAY_EVALUATOR_KEY and owner.is_active
             and owner.has_perms(("catalog.add_dataset", "scoring.run_scoring")))
        or not project.is_active or project.deletion_state != "active"
        or session.state not in {"running", "ready", "paused", "pausing"}
        or (pin.project_id, pin.session_id) != (project.public_id, session.public_id)
        or pin.labels_key != key
        or not re.fullmatch(r"[0-9a-f]{64}", pin.labels_sha256)
    ):
        raise ValueError("Invalid session label scope.")
    request = LabelRequest.objects.filter(
        public_id=request_id, status="pending", expires_at__gt=now, expires_at__lte=F("budget__deadline_at"),
        budget_id=session.budget_id, budget__project=project,
        window__in=session.windows.all(), window__project=project, window__policy_id=session.policy_id,
        window__budget_id=session.budget_id, window__status="sealed", window__evidence_issue="",
    ).select_related("window").first()
    if not request or not ScoringSession.objects.filter(
        scope="replay", subject_id=pin.session_id, project=project, revision_id=pin.revision_id,
        version_id=request.window.champion_id, version__deletion_requested=False,
    ).exists():
        raise ValueError("Invalid session label request.")
    if not Dataset.objects.filter(
        public_id=pin.snapshot_id, project=project, state="ready", verified=True,
        labels_key=key, labels_sha256=pin.labels_sha256,
    ).exists():
        raise ValueError("Invalid sealed label snapshot.")

    items = {}
    keys = request.window.replay_keys or {}
    for item in request.items.filter(status="reserved").select_related("window_sample__prediction"):
        sample = item.window_sample
        prediction = sample.prediction
        sample_id = prediction.public_id
        source_id = keys.get(str(sample_id))
        if (
            not isinstance(source_id, str) or not source_id or len(source_id) > 128
            or uuid5(pin.session_id, source_id) != sample_id
            or sample.window_id != request.window_id or sample.pool != request.purpose
            or prediction.project_id != project.pk or prediction.model_version_id != request.window.champion_id
        ):
            raise ValueError("Invalid session label reservation.")
        items[sample_id] = {
            "item_id": str(item.public_id), "session_sample_id": str(sample_id), "source_sample_id": source_id,
        }
    eligible = items.keys() if eligible_sample_ids is None else set(eligible_sample_ids)
    if eligible - items.keys():
        raise ValueError("Sample is outside the label request.")
    selected = [item for sample_id, item in items.items() if sample_id in eligible]
    if not selected:
        return request, None

    try:
        storage = S3Storage()
        signed_at = timezone.now()
        ttl = min(60, int((request.expires_at - signed_at).total_seconds()))
        if ttl < 1:
            return request, None
        url = storage.presigned_get(f"s3://{storage.bucket}/{key}", expires_in=ttl)
    except (BotoCoreError, ClientError) as exc:
        raise OSError("Could not authorize reading sealed labels.") from exc
    if timezone.now().replace(microsecond=0) + timedelta(seconds=ttl) > request.expires_at:
        return request, None  # SigV4 timestamps use whole seconds. Signing may have refreshed credentials.
    return request, {
        "mode": "session-v1",
        "project_id": str(pin.project_id), "session_id": str(pin.session_id), "revision_id": str(pin.revision_id),
        "snapshot_id": str(pin.snapshot_id), "labels_sha256": pin.labels_sha256, "labels_url": url,
        "request": str(request.public_id), "deadline": request.expires_at.isoformat(),
        "grant_expires_at": (signed_at + timedelta(seconds=ttl)).isoformat(), "label_cutoff": label_cutoff,
        "items": selected,
    }


def deliver(session, pin, request_id, *, label_cutoff=None, eligible_sample_ids=None):
    """Reconcile one request using the existing evaluator capability reissue."""
    request, payload = build_request(
        session, pin, request_id, label_cutoff=label_cutoff, eligible_sample_ids=eligible_sample_ids,
    )
    if payload:
        _deliver_request(session.project.pk, request, payload)

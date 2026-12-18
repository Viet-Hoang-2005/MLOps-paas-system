"""Checkpoint and logical-prediction writer for pinned-Version scoring.

Work is claimed in a short transaction, scored with no database lock held, and
committed only after the session, lease, Version, revision and owner are
rechecked. Duplicate deliveries and lost workers are harmless: a stale lease
cannot commit, and one sample owns exactly one row.
"""

from collections import namedtuple
from contextlib import ExitStack
from datetime import timedelta
from uuid import uuid4, uuid5

from django.conf import settings
from django.db import transaction
from django.db.models import F
from django.utils import timezone

from apps.ct.labeling import project_lock
from common.api.exceptions import Conflict

from .client import Retryable, Stop, score_batch
from .models import TERMINAL_STATES, ScoredSample, ScoringSession

__all__ = ["Retryable", "Stop", "score_batch", "Sample", "register_scope", "create_session", "claim", "commit",
           "release", "stop_session", "request_stop", "run"]

Sample = namedtuple("Sample", "key features")
Claim = namedtuple("Claim", "session lease offset samples")
# source_factory(session) -> deterministic read(offset, limit) -> [Sample], with optional task-local close().
# validate(session) -> stop reason or None; L2 and L9 recheck their own revision or Replay state here.
Scope = namedtuple("Scope", "source_factory validate batch_limit prediction_namespace", defaults=(None, None))
SCOPES: dict[str, Scope] = {}


def register_scope(scope, source_factory, validate=lambda session: None, *, batch_limit=None, prediction_namespace=None):
    SCOPES[scope] = Scope(source_factory, validate, batch_limit, prediction_namespace)


def _batch_limit(session):
    limit = min(session.batch_size, session.total - session.cursor)
    gate = SCOPES[session.scope].batch_limit
    return min(limit, gate(session)) if gate else limit


def _enabled(project):
    return settings.SCORING_ENABLED and project.owner.is_active and project.owner.has_perm("scoring.run_scoring")


def create_session(project, version, scope, subject_id, revision_id, total, *, batch_size=500, max_concurrency=4):
    """One session per (scope, subject). A retried create returns it; a changed retry conflicts."""
    if not _enabled(project):
        raise Stop("not_enabled")
    if version.project_id != project.pk or version.deletion_requested:
        raise Stop("version_unavailable")
    pins = {"project": project, "version": version, "revision_id": revision_id, "total": total}
    session, _ = ScoringSession.objects.get_or_create(
        scope=scope, subject_id=subject_id,
        defaults={**pins, "batch_size": batch_size, "max_concurrency": max_concurrency},
    )
    if any(getattr(session, key) != value for key, value in pins.items()):
        raise Conflict("The scoring session already exists with different pins.")
    return session


def _finish(session, state, reason):
    session.state, session.stop_reason, session.lease_token, session.lease_expires_at = state, reason, None, None
    session.save(update_fields=["state", "stop_reason", "lease_token", "lease_expires_at", "updated_at"])


def _unusable(session):
    """The stop reason that makes this session unscorable right now, or None."""
    project = session.project
    if not project.is_active or project.deletion_state != "active":
        return "project_unavailable"
    if not _enabled(project):
        return "not_enabled"
    version = session.version
    if version.project_id != project.pk or version.deletion_requested:
        return "version_unavailable"
    scope = SCOPES.get(session.scope)
    return "scope_unavailable" if scope is None else scope.validate(session)


def claim(session_id, *, read=None):
    """Lease the next batch, or None when there is nothing to do. Takes no Project lock."""
    with transaction.atomic():
        session = (
            ScoringSession.objects.select_for_update(of=("self",))
            .select_related("project__owner", "version")
            .filter(public_id=session_id)
            .first()
        )
        now = timezone.now()
        if not session or session.state in TERMINAL_STATES:
            return None
        if session.lease_token and session.lease_expires_at > now:
            return None
        if session.state == "stopping":
            _finish(session, "stopped", session.stop_reason or "stopped")
            return None
        if reason := _unusable(session):
            _finish(session, "failed", reason)
            return None
        if session.cursor >= session.total:
            _finish(session, "completed", "completed")
            return None
        if not (limit := _batch_limit(session)):
            return None
        session.state, session.lease_token = "running", uuid4()
        session.lease_expires_at = now + timedelta(seconds=settings.SCORING_LEASE_SECONDS)
        session.save(update_fields=["state", "lease_token", "lease_expires_at", "updated_at"])
    current = Claim(session, session.lease_token, session.cursor, [])
    try:
        if read:
            samples = read(session, limit)
        else:
            source = SCOPES[session.scope].source_factory(session)
            try:
                samples = source.read(session.cursor, limit)
            finally:
                if close := getattr(source, "close", None):
                    close()
    except Stop as stop:
        stop_session(current, stop.reason)
        return None
    except Retryable:
        if release(current):
            raise
        return None
    return current._replace(samples=samples)


def release(claim):
    """Give the lease back after a transient failure. False when the run ended instead (stop or too many attempts)."""
    with transaction.atomic():
        session = ScoringSession.objects.select_for_update(of=("self",)).filter(pk=claim.session.pk).first()
        if not session or session.lease_token != claim.lease or session.state in TERMINAL_STATES:
            return False
        if session.state == "stopping":
            _finish(session, "stopped", session.stop_reason or "stopped")
            return False
        session.attempts += 1
        if session.attempts >= settings.SCORING_MAX_ATTEMPTS:
            _finish(session, "failed", "scoring_unavailable")
            return False
        session.lease_token = session.lease_expires_at = None
        session.save(update_fields=["attempts", "lease_token", "lease_expires_at", "updated_at"])
        return True


def stop_session(claim, reason):
    """End the run for a reason retrying cannot fix. A pending user stop wins over the failure reason."""
    with transaction.atomic():
        session = ScoringSession.objects.select_for_update(of=("self",)).filter(pk=claim.session.pk).first()
        if session and session.lease_token == claim.lease and session.state not in TERMINAL_STATES:
            stopping = session.state == "stopping"
            _finish(session, "stopped" if stopping else "failed", session.stop_reason if stopping else reason)


def commit(claim, results):
    """Write one scored batch and advance the checkpoint. False means the batch was discarded."""
    keys = [sample.key for sample in claim.samples]
    with transaction.atomic():
        # Brief and DB-only: serializes against project deletion and CT registration, never against scoring.
        project_lock(claim.session.project_id)
        session = (
            ScoringSession.objects.select_for_update(of=("self",))
            .select_related("project__owner", "version")
            .filter(pk=claim.session.pk)
            .first()
        )
        if not session or session.state in TERMINAL_STATES:
            return False
        if session.lease_token != claim.lease or session.lease_expires_at <= timezone.now():
            return False
        if session.state == "stopping":
            _finish(session, "stopped", session.stop_reason or "stopped")
            return False
        if session.cursor != claim.offset:
            return False
        if reason := _unusable(session):
            _finish(session, "failed", reason)
            return False
        limit = _batch_limit(session)
        if not limit:
            session.lease_token = session.lease_expires_at = None
            session.save(update_fields=["lease_token", "lease_expires_at", "updated_at"])
            return False
        if len(keys) != limit or len(set(keys)) != len(keys):
            _finish(session, "failed", "source_changed")
            return False
        rows = []
        namespace_for = SCOPES[session.scope].prediction_namespace
        namespace = namespace_for(session) if namespace_for else session.public_id
        for ordinal, key in enumerate(keys, start=claim.offset):
            result = results[key]
            ok = bool(result.get("ok"))
            rows.append(ScoredSample(
                session=session, sample_key=key, ordinal=ordinal, prediction_id=uuid5(namespace, key), ok=ok,
                prediction=result.get("prediction") if ok else None,
                confidence=result.get("confidence") if ok else None,
                positive_class_probability=result.get("positive_class_probability") if ok else None,
                decision_threshold=result.get("decision_threshold") if ok else None,
                calibration_version=(result.get("calibration_version") or "") if ok else "",
                class_mapping=(result.get("class_mapping") or {}) if ok else {},
                error_code="" if ok else str(result.get("code", ""))[:32],
            ))
        ScoredSample.objects.bulk_create(rows, ignore_conflicts=True)
        session.cursor, session.attempts = claim.offset + len(rows), 0
        session.lease_token = session.lease_expires_at = None
        if session.cursor == session.total:
            session.state, session.stop_reason = "completed", "completed"
        session.save(update_fields=["cursor", "attempts", "lease_token", "lease_expires_at",
                                    "state", "stop_reason", "updated_at"])
        return True


def request_stop(session_id):
    """Stop now when idle; otherwise mark it so the in-flight batch is discarded at commit."""
    with transaction.atomic():
        session = ScoringSession.objects.select_for_update(of=("self",)).filter(public_id=session_id).first()
        if not session or session.state in TERMINAL_STATES:
            return
        if session.lease_token and session.lease_expires_at > timezone.now():
            session.state, session.stop_reason = "stopping", "stopped"
            session.save(update_fields=["state", "stop_reason", "updated_at"])
        else:
            _finish(session, "stopped", "stopped")


def run(session_id):
    """Score until done. Returns "done", or "retry" after a transient failure (lease released)."""
    with ExitStack() as resources:
        source = None

        def read(session, limit):
            nonlocal source
            if source is not None:
                return source.read(session.cursor, limit)
            candidate = SCOPES[session.scope].source_factory(session)
            if close := getattr(candidate, "close", None):
                source = candidate
                resources.callback(close)
            return candidate.read(session.cursor, limit)

        while True:
            try:
                current = claim(session_id, read=read)
            except Retryable:
                return "retry"
            if current is None:
                break
            dispatch = ScoringSession.objects.filter(
                pk=current.session.pk, lease_token=current.lease, state="running",
                lease_expires_at__gt=timezone.now(),
            )
            if not dispatch.update(batch_dispatches=F("batch_dispatches") + 1):
                return "done"
            try:
                results = score_batch(current.session, [(sample.key, sample.features) for sample in current.samples])
            except Retryable:
                return "retry" if release(current) else "done"
            except Stop as stop:
                stop_session(current, stop.reason)
                return "done"
            commit(current, results)
    return "done"

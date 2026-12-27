"""Window membership is frozen in PostgreSQL before any object is written."""

import hashlib
import math
from collections import defaultdict
from datetime import UTC, datetime, timedelta

from django.db import transaction
from django.db.models import Max
from django.utils import timezone

from apps.ct.labeling import enqueue, project_lock
from apps.ct.models import CTServingPeriod, EvidenceWindow, EvidenceWindowSample, LabelBudget
from apps.production.models import PredictionRecord
from ct_statistics import VERSION, atc_error, canonical_json, cbpe_error, pool_and_rank
from infrastructure.storage.paths import project_prefix

MAX_ROWS = 20000
MAX_SNAPSHOT_BYTES = 64 * 1024**2


def decision_enabled(config):
    return bool(config.get("automation_recipe")) or config.get("execution_mode") == "record_only"


def sync_champion(project):
    """Called with the project locked when its serving pointer or active policy changes."""
    policy = project.maintenance_policies.filter(is_active=True).first()
    live = policy is not None and policy.config.get("mode") == "live"
    champion_id = project.active_deployment.version_id if project.active_deployment_id else None
    now = timezone.now()
    current = None
    # An open period of an inactive policy would claim the predictions of the active one.
    for period in CTServingPeriod.objects.select_related("budget").filter(
        policy__project=project, ends_at__isnull=True,
    ):
        if live and period.policy_id == policy.pk and period.champion_id == champion_id:
            current = period
            continue
        period.ends_at = min(now, period.budget.deadline_at)
        period.next_scan_at = now
        period.save(update_fields=["ends_at", "next_scan_at"])
    # A new version requires a matching calibration and reference registered by the operator.
    if current or not live or champion_id != policy.config["champion_pk"]:
        return
    budget = LabelBudget.objects.get(project=project, episode_key=policy.config["episode"])
    if now < budget.deadline_at:
        CTServingPeriod.objects.create(
            policy=policy, budget=budget, champion_id=champion_id, starts_at=now, next_start_at=now, next_scan_at=now,
        )


def create_window(policy, budget, champion_id, start, end, replay_keys=None):
    ordinal = policy.evidence_windows.aggregate(last=Max("ordinal"))["last"] or 0
    window = EvidenceWindow.objects.create(
        project_id=policy.project_id, policy=policy, budget=budget, champion_id=champion_id, ordinal=ordinal + 1,
        reference_snapshot_id=policy.config["reference_pk"], starts_at=start, ends_at=end, replay_keys=replay_keys,
        freeze_at=end + timedelta(seconds=policy.config["grace_seconds"]),
    )
    enqueue(policy.project_id, "seal-window", window.public_id, window.freeze_at)
    return window


@transaction.atomic
def materialize_period(period_id, now):
    period = CTServingPeriod.objects.select_related("policy", "budget").filter(pk=period_id).first()
    if not period:
        return
    project = project_lock(period.policy.project_id)
    if project.deletion_state != "active":
        return
    period.refresh_from_db()
    if period.next_scan_at is None or period.next_scan_at > now:
        return
    if period.policy.config.get("origin") == "self_service":
        from apps.ctconfig.access import capabilities

        live_access = capabilities(project)["live_ct"]
        if period.policy.config.get("deactivated_reason") == "live_access_revoked" or not live_access:
            if period.policy.is_active:
                from apps.ctconfig.execution import deactivate_live

                deactivate_live(project, reason="live_access_revoked")
                period.refresh_from_db(fields=["ends_at"])
            period.next_scan_at = None
            period.ends_at = period.ends_at or now
            period.save(update_fields=["next_scan_at", "ends_at"])
            return
    duration = period.policy.config["window_seconds"]
    cutoff = period.ends_at or period.budget.deadline_at
    start = period.next_start_at
    for _ in range(20):
        if start >= cutoff:
            break
        # The first interval may be shortened to align subsequent windows to UTC.
        boundary = (int(start.timestamp()) // duration + 1) * duration
        end = min(datetime.fromtimestamp(boundary, UTC), cutoff)
        if end > now:
            break
        create_window(period.policy, period.budget, period.champion_id, start, end)
        start = end
    period.next_start_at = start
    period.next_scan_at = None if start >= cutoff else min(
        datetime.fromtimestamp((int(start.timestamp()) // duration + 1) * duration, UTC), cutoff
    )
    if start >= cutoff and period.ends_at is None:
        period.ends_at = cutoff
    period.save(update_fields=["ends_at", "next_start_at", "next_scan_at"])


def predictions(window):
    records = PredictionRecord.objects.all()
    if window.policy.config.get("origin") == "self_service" and window.replay_keys is not None:
        session_id = window.replay_sessions.values_list("public_id", flat=True).first()
        records = (
            PredictionRecord.all_objects.filter(replay_session_id=session_id) if session_id else records.none()
        )
    return records.filter(
        project_id=window.project_id, model_version_id=window.champion_id,
        observed_at__gte=window.starts_at, observed_at__lt=window.ends_at,
    )


def late_predictions(window):
    """Late events are retained separately from EvidenceWindowSample in PredictionRecord."""
    if not window.membership_frozen_at or window.evidence_issue == "window_too_large":
        return PredictionRecord.objects.none()
    rows = predictions(window).filter(evidence_window_sample__isnull=True)
    if window.replay_keys is not None:
        rows = rows.filter(created_at__gt=window.membership_frozen_at)
    return rows


def row_matches(row, config):
    return (
        row.positive_class_probability is not None and math.isfinite(row.positive_class_probability)
        and row.decision_threshold == config["threshold"] and row.calibration_version == config["calibration_version"]
        and row.class_mapping == config["class_mapping"]
        and isinstance(row.features, dict) and set(config["features"]).issubset(row.features)
        and row.prediction == config["class_mapping"]["1" if row.positive_class_probability >= config["threshold"] else "0"]
    )


@transaction.atomic
def freeze_membership(window, now):
    project = project_lock(window.project_id)
    window.refresh_from_db()
    if project.deletion_state != "active" or window.membership_frozen_at or now < window.freeze_at:
        return
    config = window.policy.config
    rows = predictions(window).filter(created_at__lte=window.freeze_at, evidence_window_sample__isnull=True)
    if window.replay_keys is not None:
        # Replay predictions can be ingested from a historical clock before the manifest is registered.
        rows = predictions(window).filter(
            public_id__in=window.replay_keys, evidence_window_sample__isnull=True
        )
    rows = list(rows.order_by("observed_at", "public_id")[: MAX_ROWS + 1])
    issue = ""
    groups = defaultdict(list)
    if not rows:
        issue = "empty_window"
    elif len(rows) > MAX_ROWS:
        issue = "window_too_large"
    elif window.replay_keys is not None and len(rows) != len(window.replay_keys):
        issue = "incomplete_replay_membership"
    else:
        for row in rows:
            public_id = str(row.public_id)
            sample_key = window.replay_keys[public_id] if window.replay_keys is not None else public_id
            pool, rank = pool_and_rank(window.budget.seed, sample_key, config["pool_percent"])
            accepted = row_matches(row, config)
            if not accepted:
                issue = "prediction_contract_mismatch"
            groups[pool if accepted else "hidden"].append((rank, sample_key, row, accepted))
    samples = []
    for pool, entries in groups.items():
        for rank, (_, key, row, accepted) in enumerate(sorted(entries), start=1):
            samples.append(EvidenceWindowSample(
                window=window, prediction=row, pool=pool, randomized_rank=rank, sample_key=key,
                quality_status="accepted" if accepted else "rejected",
                quality_reason="" if accepted else "prediction_contract_mismatch",
            ))
    EvidenceWindowSample.objects.bulk_create(samples)
    window.membership_frozen_at = now
    window.evidence_issue = issue
    window.sample_count = len(samples)
    window.save(update_fields=["membership_frozen_at", "evidence_issue", "sample_count", "updated_at"])


@transaction.atomic
def invalidate_snapshot(event, window, reason):
    project = project_lock(window.project_id)
    if project.deletion_state == "active" and event_is_current(event):
        window.status = "invalid"
        window.evidence_issue = reason
        window.save(update_fields=["status", "evidence_issue", "updated_at"])
        if decision_enabled(window.policy.config):
            enqueue(project.pk, "evaluate-window", window.public_id)


def seal_window(event, window, storage, now):
    freeze_membership(window, now)
    window.refresh_from_db()
    if not window.membership_frozen_at or window.sealed_at or window.status == "invalid":
        return True
    payload = bytearray()
    probabilities = []
    for sample in window.samples.select_related("prediction").order_by("prediction__observed_at", "sample_key"):
        row = sample.prediction
        payload.extend(canonical_json({
            "prediction_id": str(row.public_id), "sample_key": sample.sample_key, "pool": sample.pool,
            "rank": sample.randomized_rank, "quality": sample.quality_status,
            "observed_at": row.observed_at.isoformat(),
            "features": {key: row.features[key] for key in window.policy.config["features"]}
            if sample.quality_status == "accepted" else {},
            "prediction": row.prediction,
            "positive_class_probability": row.positive_class_probability, "decision_threshold": row.decision_threshold,
            "calibration_version": row.calibration_version, "class_mapping": row.class_mapping,
        }) + b"\n")
        if len(payload) > MAX_SNAPSHOT_BYTES:
            invalidate_snapshot(event, window, "snapshot_too_large")
            return True
        if sample.quality_status == "accepted":
            probabilities.append(row.positive_class_probability)
    checksum = hashlib.sha256(payload).hexdigest()
    prefix = project_prefix(window.project.owner.tenant_id, window.project.public_id)
    key = f"{prefix}/ct/evidence/{window.public_id}/{checksum}.jsonl"
    if not event_is_current(event):
        return True
    stored = storage.put(key, bytes(payload), "application/x-ndjson")
    if storage.compute_sha256(stored.uri) != checksum:
        raise ValueError("Snapshot checksum mismatch.")
    with transaction.atomic():
        project = project_lock(window.project_id)
        if project.deletion_state != "active" or not event_is_current(event):
            return True
        config = window.policy.config
        window.prediction_manifest_uri = stored.uri
        window.prediction_manifest_checksum = checksum
        window.sealed_at = timezone.now()
        window.status = "invalid" if window.evidence_issue else "sealed"
        window.estimator = {
            "version": VERSION, "samples": len(probabilities), "reason": window.evidence_issue or None,
            "calibration_snapshot_id": config["calibration_id"], "atc_threshold": config["atc_threshold"],
            "decision_threshold": config["threshold"],
        }
        if not window.evidence_issue:
            window.estimator.update(
                cbpe_error=cbpe_error(probabilities, config["threshold"]),
                atc_error=atc_error(probabilities, config["atc_threshold"]),
            )
            enqueue(project.pk, "analyze-window", window.public_id)
        elif decision_enabled(config):
            enqueue(project.pk, "evaluate-window", window.public_id)
        window.save(update_fields=[
            "prediction_manifest_uri", "prediction_manifest_checksum", "sealed_at", "status", "estimator", "updated_at",
        ])
    return True


def event_is_current(event):
    return type(event).objects.filter(
        pk=event.pk, lease_token=event.lease_token, lease_until__gt=timezone.now(), completed_at__isnull=True,
    ).exists()

"""B4 evaluation on sealed evidence and request-scoped feedback."""

from collections import Counter
from datetime import timedelta
from heapq import nsmallest

from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from apps.ct.evidence import decision_enabled, event_is_current
from apps.ct.labeling import enqueue, project_lock, release, reserve
from apps.ct.models import EvidenceWindowSample, Feedback, LabelRequest, MaintenanceDecision, MaintenanceRun
from apps.notifications import events
from ct_statistics import POOLS, decide_b4, stable_hash, verify_error


def label_rows(windows, purpose):
    return Feedback.objects.filter(
        request_item__request__window__in=windows,
        request_item__request__purpose=purpose,
        request_item__window_sample__pool=purpose,
        request_item__status="revealed",
    ).select_related("prediction", "request_item__window_sample").order_by(
        "request_item__request__window__ordinal", "request_item__window_sample__randomized_rank",
    )


def verification_errors(labels):
    return sum(row.prediction.class_mapping.get(row.true_label) != row.prediction.prediction for row in labels)


def record(window, action, reason, *, round_number=0, counts=None, details=None):
    last = window.decisions.order_by("-evaluation_attempt").first()
    counts = counts or {}
    evidence = {
        "checksum": window.prediction_manifest_checksum, "round": round_number,
        **window.verification.get("confirmed_evidence", {}), **(details or {}),
    }
    fields = {
        "action": action, "reason_code": reason, "evidence": evidence,
        **{f"{pool}_label_count": counts.get(pool, 0) for pool in POOLS},
    }
    if last and all(getattr(last, field) == value for field, value in fields.items()):
        return last
    return MaintenanceDecision.objects.create(
        window=window, policy=window.policy, expected_champion_id=window.champion_id,
        evaluation_attempt=last.evaluation_attempt + 1 if last else 1, **fields,
    )


def remaining_quota(window, pool):
    window.budget.refresh_from_db()
    budget = window.budget
    if budget.status != "open":
        return 0
    used = sum(getattr(budget, f"{name}_{state}") for name in POOLS for state in ("used", "held"))
    remaining = getattr(budget, f"{pool}_quota") - getattr(budget, f"{pool}_held") - getattr(budget, f"{pool}_used")
    return max(0, min(remaining, budget.total_quota - used))


def available(window, pool, maximum):
    samples = window.samples.filter(pool=pool, label_request_item__isnull=True).count()
    return min(maximum, remaining_quota(window, pool), samples)


def request_labels(window, pool, number, count, deadline):
    return reserve(
        window, {"purpose": pool, "round": number, "count": count, "expires_at": deadline},
        f"b4:{pool}:{number}",
    )


def support(labels, minimum):
    positives = sum(row.true_label == "1" for row in labels)
    return len(labels) >= minimum["rows"] and minimum["positives"] <= positives < len(labels)


def collection_windows(window):
    return window.policy.evidence_windows.filter(
        champion_id=window.champion_id, budget_id=window.budget_id, status="sealed", evidence_issue="",
        sealed_at__isnull=False,
    ).order_by("ordinal")


def replay_counts(window, windows, pool):
    limit = remaining_quota(window, pool)
    if not limit:
        return {}
    requested = LabelRequest.objects.filter(window__in=windows, purpose=pool, request_round=1)
    samples = EvidenceWindowSample.objects.filter(
        window__in=windows, pool=pool, label_request_item__isnull=True,
    ).exclude(window_id__in=requested.values("window_id")).values_list("sample_key", "window_id")
    # RQ1 ranks across sealed windows. Each window's share is a prefix of its frozen local rank.
    seed = window.budget.seed
    ranked = ((stable_hash(seed, "rank", key), key, pk) for key, pk in samples.iterator())
    return Counter(pk for _, _, pk in nsmallest(limit, ranked))


def terminal(window):
    window.verification = {**window.verification, "terminal": True}
    window.save(update_fields=["verification", "updated_at"])
    return True


def collect(project, window, now):
    config = window.policy.config
    policy = config["pilot_model"]
    windows = collection_windows(window)
    labels = {pool: list(label_rows(windows, pool)) for pool in ("train", "gate")}
    counts = {pool: len(rows) for pool, rows in labels.items()}
    counts["verify"] = label_rows([window], "verify").count()
    record_only = config.get("execution_mode") == "record_only"
    if not record_only and project.maintenance_runs.filter(state__in=MaintenanceRun.ACTIVE_STATES).exists():
        record(window, "hold", "maintenance_in_progress", counts=counts)
        return terminal(window)
    candidate_only = config.get("execution_mode") == "candidate_only"
    if all(support(labels[pool], policy[key]) for pool, key in (("train", "retrain"), ("gate", "gate"))):
        if candidate_only or config.get("execution_mode") == "live_automation":
            from apps.ct import candidate

            reason = candidate.admission_reason(project, window.policy)
            if reason:
                record(window, "hold", reason, counts=counts)
                return terminal(window)
        decision = record(window, "retrain", "label_requirements_met", counts=counts)
        if record_only:
            return terminal(window)
        run, _ = MaintenanceRun.objects.get_or_create(
            decision=decision,
            defaults={
                "project": project, "expected_champion_id": window.champion_id,
                "expected_deployment_id": project.active_deployment_id, "deadline_at": window.budget.deadline_at,
                "recipe": {
                    **config["automation_recipe"],
                    "feedback": {pool: [str(row.public_id) for row in rows] for pool, rows in labels.items()},
                    **({"session_id": str(window.replay_sessions.get(policy=window.policy).public_id)}
                       if candidate_only else {}),
                },
            },
        )
        enqueue(project.pk, "maintenance", run.public_id)
        for request in LabelRequest.objects.filter(
            window__in=windows, purpose__in=("train", "gate"), status="pending", idempotency_key__contains=":b4:",
        ):
            release(request, key=f"run:{run.public_id}")
        return terminal(window)
    collection_start = parse_datetime(window.verification["confirmed_at"])
    deadline = min(window.budget.deadline_at, collection_start + timedelta(seconds=config["window_seconds"]))
    budget = window.budget
    exhausted = (
        config["mode"] == "replay" and budget.train_used == budget.train_quota and budget.gate_used == budget.gate_quota
    )
    if now >= deadline or exhausted:
        record(window, "hold", "insufficient_train_or_gate_labels", counts=counts)
        return terminal(window)
    record(window, "hold", "collecting_train_and_gate_labels", counts=counts,
           details={"review_at": deadline.isoformat()})
    requested = 0
    for pool, key in (("train", "retrain"), ("gate", "gate")):
        if support(labels[pool], policy[key]):
            continue
        if config["mode"] == "replay":
            allocation = replay_counts(window, windows, pool)
            for eligible in windows:
                if count := allocation.get(eligible.pk):
                    request_labels(eligible, pool, 1, count, deadline)
            continue
        for eligible in windows:
            if eligible.label_requests.filter(purpose=pool, request_round=1).exists():
                continue
            count = available(eligible, pool, window.budget.total_quota)
            if count:
                request_labels(eligible, pool, 1, count, deadline)
                requested += count
    if requested:
        events.notify_ct_labels_needed(window, "collect", "Train and Gate", requested, deadline)
    return False


@transaction.atomic
def evaluate(event, window):
    project = project_lock(window.project_id)
    if not event_is_current(event) or not project.is_active or project.deletion_state != "active":
        return True
    window.refresh_from_db()
    config = window.policy.config
    if not decision_enabled(config) or window.verification.get("terminal"):
        return True
    if config.get("origin") == "self_service":
        from apps.ctconfig.access import capabilities

        capability = "replay" if config["mode"] == "replay" else "live_ct"
        if not capabilities(project)[capability]:
            record(window, "hold", "feature_access_revoked")
            return terminal(window)
    if config.get("origin") == "self_service" and config["mode"] == "replay":
        active = window.replay_sessions.filter(state__in=("running", "pausing", "paused")).exists()
    else:
        active = window.policy.is_active
    if not active or not project.active_deployment_id or (
        project.active_deployment.version_id != window.champion_id
        or project.maintenance_runs.filter(state="verifying_cutover").exists()
    ):
        record(window, "hold", "champion_or_policy_changed")
        return terminal(window)
    if window.status != "sealed" or window.evidence_issue or not window.budget_id:
        record(window, "hold", "invalid_evidence")
        return terminal(window)
    now = timezone.now()
    if window.budget.deadline_at <= now:
        record(window, "hold", "episode_ended")
        return terminal(window)
    if window.verification.get("confirmed_harm"):
        return collect(project, window, now)
    policy = config["pilot_model"]
    reference = config["reference_errors"]
    estimate = window.estimator.get("cbpe_error")
    full = (
        window.sample_count == policy["window_size"] if config["mode"] == "replay"
        else window.ends_at - window.starts_at == timedelta(seconds=config["window_seconds"])
    )
    triggers = []
    if full and window.ordinal % policy["audit_k"] == 0:
        triggers.append("audit")
    if window.drift.get("has_drift"):
        triggers.append("drift")
    if estimate is not None and estimate - reference["errors"] / reference["rows"] > policy["delta_harm"]:
        triggers.append("cbpe")
    due = bool(triggers)
    requests = window.label_requests.filter(purpose="verify").order_by("request_round")
    current = requests.last()
    if current and current.status == "pending":
        return False
    round_number = current.request_round if current else 0
    labels = list(label_rows([window], "verify")) if current else []
    positives = sum(row.true_label == "1" for row in labels)
    errors = verification_errors(labels)
    evidence = verify_error(errors, len(labels), positives, reference, estimate, policy) if current else {}
    evidence.update(
        triggers=triggers, sample_count=len(labels), positive_labels=positives,
        observed_error=errors / len(labels) if labels else None,
    )
    if round_number > 2:
        record(window, "hold", "unsupported_verification_round", round_number=round_number,
               counts={"verify": len(labels)}, details=evidence)
        return terminal(window)
    # Deadlines are anchored to the sealed evidence, including on reconciliation.
    next_round = round_number + 1
    seconds = config["window_seconds"] // 2 if not current else config["window_seconds"]
    deadline = min(window.budget.deadline_at, window.sealed_at + timedelta(seconds=seconds))
    count = available(window, "verify", policy["m1" if not current else "m2"]) if due or current else 0
    # Offline Replay reviews round one half a window later, capped at the final tick.
    remaining = window.verification.get("replay_remaining")
    if current and remaining is not None and remaining <= policy["window_size"] // 2:
        count = 0
    action, reason = decide_b4(
        due=due, round_number=round_number, evidence=evidence,
        new_labels=any(row.request_item.request_id == current.pk for row in labels) if current else False,
        can_request=bool(count and now < deadline), policy=policy,
    )
    if action == "REQUEST_LABELS":
        result = request_labels(window, "verify", next_round, count, deadline)
        record(window, "request_labels", reason, round_number=next_round, counts={"verify": len(labels)},
               details={**evidence, "request_id": result["id"], "review_at": deadline.isoformat()})
        if config["mode"] != "replay":
            events.notify_ct_labels_needed(window, f"verify-{next_round}", "Verify", count, deadline)
        return False
    if action == "HARM":
        record(window, "hold", "confirmed_harm", round_number=round_number, counts={"verify": len(labels)}, details=evidence)
        window.verification = {
            **window.verification, "confirmed_harm": True, "confirmed_at": now.isoformat(),
            "confirmed_evidence": {**evidence, "round": round_number},
        }
        window.save(update_fields=["verification", "updated_at"])
        return collect(project, window, now)
    record(window, action.lower(), reason, round_number=round_number, counts={"verify": len(labels)}, details=evidence)
    return terminal(window)

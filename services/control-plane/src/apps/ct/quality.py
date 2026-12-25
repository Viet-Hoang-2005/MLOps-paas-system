"""Display-only CT history from the policy and evidence bound to each window."""

from django.db.models import Prefetch
from django.utils import timezone

from apps.ct.models import LabelRequest, LabelRequestItem, MaintenanceDecision
from apps.ct.policy import verification_errors


def episode_active(project, episode_key):
    if episode_key and project.replay_sessions.filter(
        episode_key=episode_key, scenario_input__isnull=False, state__in=("ready", "running", "pausing", "paused"),
        budget__status="open", budget__deadline_at__gt=timezone.now(),
    ).exists():
        return True
    current = project.maintenance_policies.filter(is_active=True).values_list("config__episode", flat=True).first()
    if not current or (episode_key and current != episode_key):
        return False
    return project.label_budgets.filter(episode_key=current, status="open", deadline_at__gt=timezone.now()).exists()


def decision_evidence(row):
    snapshot = row.evidence
    if "sample_count" not in snapshot:
        return {"recorded": False}
    policy = row.policy.config.get("pilot_model", {})
    return {
        "recorded": True,
        **{key: snapshot.get(key) for key in (
            "round", "triggers", "sample_count", "positive_labels", "observed_error", "interval", "disagreement",
        )},
        "delta_harm": policy.get("delta_harm"),
        "min_positive_labels": policy.get("min_positive_labels"),
        "tau_disagree": policy.get("tau_disagree") if snapshot.get("disagreement") is not None else None,
    }


def quality_windows(project, episode_key):
    if not episode_key:
        episode_key = project.maintenance_policies.filter(is_active=True).values_list("config__episode", flat=True).first()
    if not episode_key:
        return project.evidence_windows.none()
    decisions = MaintenanceDecision.objects.select_related("maintenance_run__evaluation_gate").only(
        "window_id", "evidence", "verify_label_count", "decided_at",
        "maintenance_run__public_id", "maintenance_run__cutover_at", "maintenance_run__completed_at",
        "maintenance_run__state", "maintenance_run__evaluation_gate__evaluated_at",
        "maintenance_run__evaluation_gate__status",
    ).order_by("evaluation_attempt")
    # Feedback may arrive between evaluations. Include only revealed verification items.
    verified = LabelRequestItem.objects.filter(
        status="revealed", request__purpose="verify", window_sample__pool="verify", feedback__isnull=False,
    ).select_related("feedback__prediction").only(
        "request_id", "feedback__true_label", "feedback__prediction__class_mapping", "feedback__prediction__prediction",
    )
    requests = LabelRequest.objects.only(
        "window_id", "public_id", "purpose", "requested_at", "status", "requested_count",
    ).prefetch_related(
        Prefetch("items", queryset=verified, to_attr="verified"),
    ).order_by("pk")
    return project.evidence_windows.filter(budget__project=project, budget__episode_key=episode_key).select_related(
        "policy", "champion", "budget",
    ).defer("replay_keys").prefetch_related(
        Prefetch("decisions", queryset=decisions), Prefetch("label_requests", queryset=requests),
    ).order_by("policy__version", "ordinal")


def window_events(window, decisions=None):
    events = [
        {
            "kind": "label_request", "at": row.requested_at, "request_id": row.public_id,
            "purpose": row.purpose, "status": row.status, "requested_count": row.requested_count,
        }
        for row in window.label_requests.all()
    ]
    for decision in (window.decisions.all() if decisions is None else decisions):
        run = getattr(decision, "maintenance_run", None)
        if not run:
            continue
        events.append({"kind": "trigger", "at": decision.decided_at, "run_id": run.public_id})
        gate = getattr(run, "evaluation_gate", None)
        if gate and gate.evaluated_at:
            events.append({"kind": "gate", "at": gate.evaluated_at, "run_id": run.public_id, "status": gate.status})
        if run.cutover_at:
            events.append({"kind": "cutover", "at": run.cutover_at, "run_id": run.public_id})
        if run.state == "rolled_back" and run.completed_at:
            events.append({"kind": "rollback", "at": run.completed_at, "run_id": run.public_id})
    return sorted(events, key=lambda event: event["at"])


def quality_point(window):
    reference = window.policy.config.get("reference_errors", {})
    feedback = [item.feedback for row in window.label_requests.all() for item in row.verified]
    labels = len(feedback)
    observed = verification_errors(feedback) / labels if labels else None
    for decision in window.decisions.all():
        if not feedback and decision.evidence.get("observed_error") is not None:
            observed = decision.evidence["observed_error"]
            labels = decision.verify_label_count
        elif observed is None:
            labels = max(labels, decision.verify_label_count)
    return {
        "id": window.public_id, "episode_key": window.budget.episode_key, "ordinal": window.ordinal,
        "champion_id": window.champion.public_id, "policy_version": window.policy.version,
        "policy_checksum": window.policy.checksum, "starts_at": window.starts_at, "ends_at": window.ends_at,
        "reference_error": reference["errors"] / reference["rows"] if reference.get("rows") else None,
        "cbpe_error": window.estimator.get("cbpe_error"), "atc_error": window.estimator.get("atc_error"),
        "observed_error": observed, "labels_observed": labels, "has_drift": window.drift.get("has_drift"),
        "drift_score": window.drift.get("drift_score"), "events": window_events(window),
    }

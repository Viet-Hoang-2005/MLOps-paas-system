"""Resolve current Replay plan limits for a Project owner."""

from .models import ReplayPlan

DEFAULT_PLAN = "self-service"


def for_account(account):
    assigned = ReplayPlan.objects.filter(replayplanassignment__account=account).first()
    # The caller already enforces existing self-service permissions, including direct grants.
    return assigned or ReplayPlan.objects.filter(name=DEFAULT_PLAN).first()


def permits_replay(account):
    plan = for_account(account)
    return bool(plan and plan.replay_enabled)


def permits_candidates(plan, vcpu_seconds):
    return (
        plan is not None and plan.replay_enabled
        and (plan.max_candidate_vcpu_seconds is None or vcpu_seconds <= plan.max_candidate_vcpu_seconds)
    )


def limit_reason(plan, *, windows, predictions, candidate_seconds):
    if plan.max_windows is not None and windows > plan.max_windows:
        return "The Replay exceeds this plan's window limit."
    if plan.max_predictions is not None and predictions > plan.max_predictions:
        return "The Replay exceeds this plan's prediction limit."
    if candidate_seconds is not None and not permits_candidates(plan, candidate_seconds):
        return "The Candidate exceeds this plan's compute limit."
    return ""

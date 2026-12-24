"""Resolve current Replay plan limits for a Project owner."""

from .models import ReplayPlan, ReplayPlanAssignment

DEFAULT_PLAN = "self-service"
DEFAULT_MAX_MATRIX_CELLS = 18


def max_matrix_cells(plan):
    if plan is None:
        return 0
    return plan.max_matrix_cells if plan.max_matrix_cells is not None else DEFAULT_MAX_MATRIX_CELLS


def for_account(account):
    assigned = ReplayPlan.objects.filter(replayplanassignment__account=account).first()
    # The caller already enforces existing self-service permissions, including direct grants.
    return assigned or ReplayPlan.objects.filter(name=DEFAULT_PLAN).first()


def disabled_projects(field):
    """Find revoked entitlements even for dormant work, including default-plan users."""
    from apps.catalog.models import ModelProject

    projects = ModelProject.objects.filter(is_active=True, deletion_state="active")
    assignments = ReplayPlanAssignment.objects.filter(plan__in=ReplayPlan.objects.filter(**{field: True}))
    if ReplayPlan.objects.filter(name=DEFAULT_PLAN, **{field: True}).exists():
        return projects.filter(owner_id__in=ReplayPlanAssignment.objects.exclude(
            pk__in=assignments.values("pk")
        ).values("account_id"))
    return projects.exclude(owner_id__in=assignments.values("account_id"))


def permits_replay(account):
    plan = for_account(account)
    return bool(plan and plan.replay_enabled)


def permits_candidates(plan, vcpu_seconds):
    return (
        plan is not None and plan.candidate_enabled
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


def matrix_limit_reason(plan, *, cell_count, total_windows, total_predictions, total_candidate_seconds):
    if plan is None or not plan.replay_enabled:
        return "Self-service Replay is unavailable for this account."
    cap = max_matrix_cells(plan)
    if cell_count > cap:
        return f"The matrix has {cell_count} runs, exceeding this plan's limit of {cap} cells."
    if plan.max_windows is not None and total_windows > plan.max_windows * cap:
        return "The matrix exceeds this plan's total window limit."
    if plan.max_predictions is not None and total_predictions > plan.max_predictions * cap:
        return "The matrix exceeds this plan's total prediction limit."
    if (
        total_candidate_seconds
        and plan.max_candidate_vcpu_seconds is not None
        and total_candidate_seconds > plan.max_candidate_vcpu_seconds * cap
    ):
        return "The matrix exceeds this plan's total Candidate compute limit."
    return ""

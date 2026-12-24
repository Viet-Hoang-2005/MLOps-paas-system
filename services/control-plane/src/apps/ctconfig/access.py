"""Effective project capabilities after owner lookup. Admission checks quotas separately."""

from django.conf import settings

from apps.catalog.datasets import service as datasets
from apps.experiments import entitlements


def capabilities(project, plan=None):
    from .baseline import scoring_allowed

    owner = project.owner
    plan = plan or entitlements.for_account(owner)
    scoring = scoring_allowed(project)
    has_data = datasets.enabled(owner)
    replay = bool(scoring and has_data and plan and plan.replay_enabled)
    live = bool(scoring and plan and plan.live_ct_enabled)
    backends = {settings.TRAINING_BACKEND, settings.BUILD_BACKEND, settings.DEPLOYMENT_BACKEND, settings.CT_GATE_BACKEND}
    runtime = (
        settings.CT_CANDIDATE_ENABLED and len(backends) == 1
        and (backends != {"argo"} or bool(settings.ARGO_CT_GATE_WEBHOOK_URL))
    )
    candidate = bool((live or replay) and has_data and plan and plan.candidate_enabled and runtime)
    automatic = live and candidate and owner.has_perm("ct.auto_cutover")
    reasons = {}
    for name, available in (("live_ct", live), ("replay", replay), ("candidate", candidate)):
        if not available:
            if not plan or not getattr(plan, f"{name}_enabled"):
                reasons[name] = "plan_disabled"
            elif name == "candidate" and not runtime:
                reasons[name] = "runtime_unavailable"
            else:
                reasons[name] = "prerequisite_missing"
    if not automatic:
        reasons["automatic_cutover"] = reasons.get("live_ct") or reasons.get("candidate") or "permission_denied"
    return {
        "datasets": has_data, "baseline": scoring, "replay": replay, "live_ct": live,
        "candidate": candidate, "automatic_cutover": automatic, "blocked_reasons": reasons,
    }

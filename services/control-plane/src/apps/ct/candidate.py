"""Admission and owner approval for a Replay Candidate."""

from django.db import connection, transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import NotFound

from apps.ct import publication, recipes
from apps.ct.labeling import project_lock
from apps.ct.models import CTOutboxEvent, EvaluationGate, MaintenanceRun
from apps.ctconfig.revisions import RevisionError
from apps.experiments import entitlements
from apps.training.jobs.lifecycle import ACTIVE_STATUSES
from apps.training.resources.models import LocalTrainingReservation, TrainingQuotaReservation

HEAVY_STATES = ("awaiting_execution", "running", "awaiting_gate")


def lock_heavy_admission():
    if connection.vendor == "postgresql":
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_xact_lock(%s)", [76049231])


def reserved_runs():
    cleanup = CTOutboxEvent.objects.filter(kind="cleanup-maintenance", completed_at__isnull=True).values("aggregate_id")
    return MaintenanceRun.objects.filter(decision__policy__config__execution_mode="candidate_only").filter(
        Q(state__in=HEAVY_STATES) | Q(public_id__in=cleanup)
    )


def training_reserved(job_id=None):
    """A live training reservation on either backend (Docker pool or Argo quota)."""
    filters = {"active": True, **({"job_id": job_id} if job_id else {})}
    return any(model.objects.filter(**filters).exists() for model in (LocalTrainingReservation, TrainingQuotaReservation))


def admission_reason(project, policy):
    if not recipes.enabled(project):
        return "candidate_execution_disabled"
    budget = policy.config["compute_budget"]
    recipe = policy.config["automation_recipe"]["document"]
    required_seconds = recipes.required_seconds(recipe)
    if not entitlements.permits_candidates(entitlements.for_account(project.owner), required_seconds):
        return "candidate_plan_limit_exceeded"
    if (
        budget["max_training_jobs"] < 1
        or required_seconds > budget["max_vcpu_seconds"]
        or MaintenanceRun.objects.filter(decision__policy=policy).exists()
    ):
        return "compute_quota_exceeded"
    # The transaction publishes the reservation as the new MaintenanceRun.
    lock_heavy_admission()
    if MaintenanceRun.objects.filter(state__in=HEAVY_STATES).exists() or training_reserved() or (
        project.training_jobs.filter(status__in=ACTIVE_STATUSES).exists()
    ):
        return "heavy_job_quota_exceeded"
    if reserved_runs().exists():
        return "heavy_job_quota_exceeded"
    return ""


def runs(session):
    return session.project.maintenance_runs.filter(decision__policy_id=session.policy_id, decision__window__replay_sessions=session)


def view(run):
    gate = getattr(run, "evaluation_gate", None)
    config = run.decision.policy.config
    pending = run.state == "awaiting_update" and not run.recipe.get("approval")
    return {
        "id": str(run.public_id), "state": run.state, "reason": run.error_message,
        "candidate_version_id": str(run.candidate.public_id) if run.candidate_id else None,
        "gate": {"status": gate.status, "reason": gate.reason, "metric": gate.metric_name,
                 "champion": gate.champion_value, "candidate": gate.candidate_value, "delta": gate.delta,
                 "historical": gate.historical_result, "limits": config["gate_limits"]} if gate else None,
        "steps": dict(run.step_attempts.values_list("step", "status")),
        "can_approve": bool(pending and gate and gate.status == "pass"),
        "can_reject": pending,
        "approval": run.recipe.get("approval"),
        "deployment_id": str(run.deployment.public_id) if run.deployment_id else None,
        "cutover_at": run.cutover_at.isoformat() if run.cutover_at else None,
    }


@transaction.atomic
def decide(session, run_id, actor, *, approved):
    project = project_lock(session.project_id)
    if project.owner_id != actor.pk or not recipes.enabled(project):
        raise NotFound()
    session.refresh_from_db()
    run = runs(session).select_for_update().filter(public_id=run_id).first()
    config = session.policy.config
    if not run or config.get("execution_mode") != "candidate_only" or config["cutover_mode"] != "manual_approval":
        raise RevisionError("feature_blocked", "This session has no Candidate eligible for manual approval.")
    if approved and not plan_allows(project, session.policy):
        raise RevisionError("feature_blocked", "The Candidate exceeds this plan's compute limit.")
    if run.recipe.get("approval") or run.error_message == "candidate_rejected":
        if approved == bool(run.recipe.get("approval")):
            return view(run)
        raise RevisionError("version_conflict", "The owner already decided on this Candidate.")
    if (
        session.state in ("stopping", "stopped", "failed") or run.state != "awaiting_update"
        or not publication.passed_staging(run, run.deployment) or not publication.expected(project, run)
        or not publication.revision_current(project, run)
        or (run.deadline_at and run.deadline_at <= timezone.now())
    ):
        raise RevisionError("version_conflict", "The Candidate, Gate, Champion or revision changed.")
    decision = {"owner_id": str(actor.public_id), "at": timezone.now().isoformat(),
                "revision_id": config["revision_id"], "dataset_id": config["dataset_id"]}
    run.recipe = {**run.recipe, ("approval" if approved else "rejection"): decision}
    run.save(update_fields=["recipe", "updated_at"])
    if not approved:
        publication.finish(run, "held", "candidate_rejected")
    return view(run)


def plan_allows(project, policy):
    recipe = policy.config["automation_recipe"]["document"]
    return entitlements.permits_candidates(entitlements.for_account(project.owner), recipes.required_seconds(recipe))


def cancel(session):
    if not session.scenario_input_id or session.policy.config.get("execution_mode") != "candidate_only":
        return
    for run in runs(session).select_for_update().filter(state__in=(*HEAVY_STATES, "awaiting_update")):
        EvaluationGate.objects.filter(run=run, status="running").update(
            status="hold", reason="replay_cancelled", evaluated_at=timezone.now(),
        )
        publication.finish(run, "held", "replay_cancelled")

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
from common.display_names import effective_display_name, is_default_display_name

HEAVY_STATES = ("awaiting_execution", "running", "awaiting_gate")


def lock_heavy_admission():
    if connection.vendor == "postgresql":
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_xact_lock(%s)", [76049231])


def reserved_runs():
    cleanup = CTOutboxEvent.objects.filter(kind="cleanup-maintenance", completed_at__isnull=True).values("aggregate_id")
    return MaintenanceRun.objects.filter(decision__policy__config__execution_mode__in=("candidate_only", "live_automation")).filter(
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
    if not plan_allows(project, policy):
        return "candidate_plan_limit_exceeded"
    # The transaction publishes the reservation as the new MaintenanceRun.
    lock_heavy_admission()
    prior = MaintenanceRun.objects.filter(
        project=project, decision__window__budget__episode_key=policy.config["episode"],
    ).select_related("training_job")
    jobs = [run.training_job for run in prior if run.training_job_id]
    used_seconds = sum(
        job.vcpu * (job.runtime_seconds if job.completed_at else (job.max_runtime_seconds or 0))
        for job in jobs
    )
    if len(jobs) >= budget["max_training_jobs"] or used_seconds + required_seconds > budget["max_vcpu_seconds"]:
        return "compute_quota_exceeded"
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
    previous_dep = run.previous_deployment
    active_is_candidate = bool(run.deployment_id and run.project.active_deployment_id == run.deployment_id)
    instant_rollback = bool(
        active_is_candidate and run.state == "verifying_cutover"
        and previous_dep and previous_dep.status == "succeeded"
    )
    redeploy_rollback = bool(
        active_is_candidate and run.state == "applied"
        and previous_dep and previous_dep.build_id
        and previous_dep.build.status == "ready"
        and not previous_dep.version.deletion_requested
    )
    return {
        "id": str(run.public_id),
        "display_name": effective_display_name(run.display_name, run.public_id, "maintenance"),
        "is_default_name": is_default_display_name(run.display_name),
        "state": run.state, "reason": run.error_message,
        "candidate_version_id": str(run.candidate.public_id) if run.candidate_id else None,
        "training_job_id": str(run.training_job.public_id) if run.training_job_id else None,
        "training_job_display_name": (
            effective_display_name(run.training_job.display_name, run.training_job.public_id, "training")
            if run.training_job_id
            else None
        ),
        "build_id": str(run.build.public_id) if run.build_id else None,
        "build_display_name": (
            effective_display_name(run.build.display_name, run.build.public_id, "build")
            if run.build_id
            else None
        ),
        "gate": {"status": gate.status, "reason": gate.reason, "metric": gate.metric_name,
                 "champion": gate.champion_value, "candidate": gate.candidate_value, "delta": gate.delta,
                 "historical": gate.historical_result, "limits": config.get("gate_limits", {})} if gate else None,
        "steps": dict(run.step_attempts.values_list("step", "status")),
        "can_approve": bool(publication.manual(run) and pending and gate and gate.status == "pass"),
        "can_reject": publication.manual(run) and pending,
        "can_rollback": bool(instant_rollback or redeploy_rollback),
        "rollback_mode": "instant" if instant_rollback else ("redeploy" if redeploy_rollback else None),
        "previous_version_id": str(previous_dep.version.public_id) if previous_dep else None,
        "previous_version": previous_dep.version.version if previous_dep else None,
        "approval": run.recipe.get("approval"),
        "manual_rollback": run.recipe.get("manual_rollback"),
        "deployment_id": str(run.deployment.public_id) if run.deployment_id else None,
        "deployment_display_name": (
            effective_display_name(run.deployment.display_name, run.deployment.public_id, "deploy")
            if run.deployment_id
            else None
        ),
        "cutover_at": run.cutover_at.isoformat() if run.cutover_at else None,
    }


@transaction.atomic
def decide(session, run_id, actor, *, approved):
    project = project_lock(session.project_id)
    if project.owner_id != actor.pk or not recipes.enabled(project):
        raise NotFound()
    session.refresh_from_db()
    run = runs(session).select_for_update(of=("self",)).filter(public_id=run_id).first()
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


@transaction.atomic
def rollback(session, run_id, actor):
    from django.conf import settings
    from rest_framework.exceptions import ValidationError

    from apps.deployment.serving.rollout import request_deployment
    from apps.deployment.serving.rollout_tasks import claim_deployment_stop
    from common.api.exceptions import Conflict

    project = project_lock(session.project_id)
    if project.owner_id != actor.pk or not recipes.enabled(project):
        raise NotFound()
    session.refresh_from_db()
    run = (
        runs(session)
        .select_for_update(of=("self",))
        .select_related("deployment", "previous_deployment__build", "previous_deployment__version")
        .filter(public_id=run_id)
        .first()
    )
    if not run:
        raise RevisionError("feature_blocked", "No Candidate run found for rollback.")
    if run.state == "rolled_back" and run.recipe.get("manual_rollback"):
        return view(run)
    if project.active_deployment_id != run.deployment_id:
        raise RevisionError("version_conflict", "Active Champion no longer matches this Candidate deployment.")
    previous = run.previous_deployment
    if not previous:
        raise RevisionError("feature_blocked", "No previous Champion deployment is available to roll back to.")
    if run.state == "verifying_cutover":
        if previous.status != "succeeded" or not publication.runtime_healthy(previous):
            raise RevisionError("version_conflict", "Previous Champion deployment is no longer healthy for instant rollback.")
        publication.point(project, previous, invalidate_baselines=False)
        claim_deployment_stop(project, run.deployment)
        publication.enqueue(project.pk, "invalidate-rollback", run.public_id)
        run.recipe = {
            **run.recipe,
            "manual_rollback": {"owner_id": str(actor.public_id), "at": timezone.now().isoformat(), "mode": "instant"},
        }
        run.save(update_fields=["recipe", "updated_at"])
        publication.finish(run, "rolled_back", "manual_rollback")
        return view(run)
    if run.state == "applied":
        if not previous.build_id or previous.build.status != "ready" or previous.version.deletion_requested:
            raise RevisionError("version_conflict", "Previous Champion build is no longer available to redeploy.")
        try:
            deployment = request_deployment(previous.build, settings.DEPLOYMENT_BACKEND, staging=False)
        except (ValidationError, Conflict) as exc:
            raise RevisionError("version_conflict", str(exc)) from exc
        run.recipe = {
            **run.recipe,
            "manual_rollback": {
                "owner_id": str(actor.public_id),
                "at": timezone.now().isoformat(),
                "mode": "redeploy",
                "deployment_id": str(deployment.public_id),
            },
        }
        run.state = "rolled_back"
        run.error_message = "manual_rollback"
        run.save(update_fields=["recipe", "state", "error_message", "updated_at"])
        return view(run)
    raise RevisionError("version_conflict", "Rollback is only available during cutover verification or after apply.")


@transaction.atomic
def decide_live_run(project, run_id, actor, *, approved):
    project = project_lock(project.pk)
    if project.owner_id != actor.pk or not recipes.enabled(project):
        raise NotFound()
    run = project.maintenance_runs.select_for_update(of=("self",)).select_related(
        "decision__policy", "deployment", "evaluation_gate",
    ).filter(public_id=run_id).first()
    if not run:
        raise NotFound()
    config = run.decision.policy.config
    if not publication.live_self_service(run) or not publication.manual(run):
        raise RevisionError("feature_blocked", "This maintenance run does not require manual approval.")
    if approved and not plan_allows(project, run.decision.policy):
        raise RevisionError("feature_blocked", "The account plan no longer allows this Candidate.")
    if run.recipe.get("approval") or run.error_message == "candidate_rejected":
        if approved == bool(run.recipe.get("approval")):
            return view(run)
        raise RevisionError("version_conflict", "The owner already decided on this Candidate.")
    if (
        run.state != "awaiting_update"
        or not publication.passed_staging(run, run.deployment)
        or not publication.expected(project, run)
        or not publication.revision_current(project, run)
        or (run.deadline_at and run.deadline_at <= timezone.now())
    ):
        raise RevisionError("version_conflict", "The Candidate, Gate, Champion or revision changed.")
    decision = {
        "owner_id": str(actor.public_id), "at": timezone.now().isoformat(),
        "revision_id": config.get("revision_id"), "dataset_id": config.get("dataset_id"),
    }
    run.recipe = {**run.recipe, ("approval" if approved else "rejection"): decision, "cutover_source": "manual_approval"}
    run.save(update_fields=["recipe", "updated_at"])
    if not approved:
        publication.finish(run, "held", "candidate_rejected")
    return view(run)


@transaction.atomic
def rollback_live_run(project, run_id, actor):
    from django.conf import settings
    from rest_framework.exceptions import ValidationError

    from apps.deployment.serving.rollout import request_deployment
    from apps.deployment.serving.rollout_tasks import claim_deployment_stop
    from common.api.exceptions import Conflict

    project = project_lock(project.pk)
    if project.owner_id != actor.pk:
        raise NotFound()
    run = (
        project.maintenance_runs.select_for_update(of=("self",))
        .select_related("deployment", "previous_deployment__build", "previous_deployment__version")
        .filter(public_id=run_id)
        .first()
    )
    if not run:
        raise NotFound()
    if run.state == "rolled_back" and run.recipe.get("manual_rollback"):
        return view(run)
    if project.active_deployment_id != run.deployment_id:
        raise RevisionError("version_conflict", "Active Champion no longer matches this Candidate deployment.")
    previous = run.previous_deployment
    if not previous:
        raise RevisionError("feature_blocked", "No previous Champion deployment is available to roll back to.")
    if run.state == "verifying_cutover":
        if previous.status != "succeeded" or not publication.runtime_healthy(previous):
            raise RevisionError("version_conflict", "Previous Champion deployment is no longer healthy for instant rollback.")
        publication.point(project, previous, invalidate_baselines=False)
        claim_deployment_stop(project, run.deployment)
        publication.enqueue(project.pk, "invalidate-rollback", run.public_id)
        run.recipe = {
            **run.recipe,
            "manual_rollback": {"owner_id": str(actor.public_id), "at": timezone.now().isoformat(), "mode": "instant"},
        }
        run.save(update_fields=["recipe", "updated_at"])
        publication.finish(run, "rolled_back", "manual_rollback")
        return view(run)
    if run.state == "applied":
        if not previous.build_id or previous.build.status != "ready" or previous.version.deletion_requested:
            raise RevisionError("version_conflict", "Previous Champion build is no longer available to redeploy.")
        try:
            deployment = request_deployment(previous.build, settings.DEPLOYMENT_BACKEND, staging=False)
        except (ValidationError, Conflict) as exc:
            raise RevisionError("version_conflict", str(exc)) from exc
        run.recipe = {
            **run.recipe,
            "manual_rollback": {
                "owner_id": str(actor.public_id),
                "at": timezone.now().isoformat(),
                "mode": "redeploy",
                "deployment_id": str(deployment.public_id),
            },
        }
        run.state = "rolled_back"
        run.error_message = "manual_rollback"
        run.save(update_fields=["recipe", "state", "error_message", "updated_at"])
        return view(run)
    raise RevisionError("version_conflict", "Rollback is only available during cutover verification or after apply.")


def plan_allows(project, policy):
    recipe = policy.config["automation_recipe"]["document"]
    plan = entitlements.for_account(project.owner)
    if not entitlements.permits_candidates(plan, recipes.required_seconds(recipe)):
        return False
    return plan.live_ct_enabled if policy.config.get("mode") == "live" else plan.replay_enabled


def cancel(session):
    if not session.scenario_input_id or session.policy.config.get("execution_mode") != "candidate_only":
        return
    for run in runs(session).select_for_update(of=("self",)).filter(state__in=(*HEAVY_STATES, "awaiting_update")):
        EvaluationGate.objects.filter(run=run, status="running").update(
            status="hold", reason="replay_cancelled", evaluated_at=timezone.now(),
        )
        publication.finish(run, "held", "replay_cancelled")

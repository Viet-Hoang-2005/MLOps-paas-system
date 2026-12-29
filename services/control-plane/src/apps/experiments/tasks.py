"""Recover replay progress from CT records, including after lost Celery deliveries."""

import logging
from datetime import timedelta

from celery import shared_task
from django.conf import settings
from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from apps.catalog.models import ModelProject
from apps.ct.labeling import release
from apps.ct.models import MaintenanceRun
from apps.scoring.tasks import score_session

from . import dataset_replay, matrix as matrix_service, scenarios
from .models import MATRIX_TERMINAL, REPLAY_TERMINAL, ReplayMatrix, ReplayMatrixCell, ReplaySession
from .replay_sessions import cancel_requests, check_selection, command as session_command, pending_requests, snapshot

logger = logging.getLogger(__name__)

INVALID_INPUT = "The pinned input, policy, Champion or budget is no longer valid."


@shared_task(ignore_result=True)
def scan_replays():
    if not settings.CT_ENABLED:
        return
    due = (
        ReplaySession.objects.exclude(state__in=REPLAY_TERMINAL)
        .filter(
            project__is_active=True,
            project__deletion_state="active",
        )
        .order_by("checked_at", "pk")
    )
    for session_id in list(due.values_list("public_id", flat=True)[:50]):
        reconcile_replay.delay(str(session_id))
    due_matrices = (
        ReplayMatrix.objects.filter(
            state__in=("running", "pausing", "stopping"),
            project__is_active=True,
            project__deletion_state="active",
        )
        .order_by("updated_at", "pk")
    )
    from .entitlements import disabled_projects

    revoked = ReplayMatrix.objects.filter(
        state__in=("ready", "paused"), project__in=disabled_projects("replay_enabled"),
    )
    due_matrices = (due_matrices | revoked).order_by("updated_at", "pk")
    for matrix_id in list(due_matrices.values_list("public_id", flat=True)[:25]):
        reconcile_matrix.delay(str(matrix_id))


@transaction.atomic
def register(session):
    from .replay_input import register_next

    window = register_next(session)
    if window is None:
        session.wait_reason = "Waiting for prediction telemetry."
        return
    if (
        window.project_id != session.project_id
        or window.policy_id != session.policy_id
        or window.budget_id != session.budget_id
        or window.champion_id != session.policy.config["champion_pk"]
        or session.windows.filter(pk=window.pk).exists()
    ):
        raise ValueError
    session.windows.add(window)
    session.current_window = window
    session.latest_window_id = window.public_id
    session.run_id = None
    session.wait_reason = "Waiting for CT evidence."


def cutover_deadline(run):
    limits = run.decision.policy.config["operations"]
    if run.unhealthy_since:
        return run.unhealthy_since + timedelta(seconds=limits["recovery_timeout_seconds"])
    attempt = run.step_attempts.filter(step="verify_runtime").first()
    if attempt and attempt.started_at:
        return attempt.started_at + timedelta(seconds=limits["previous_deployment_retention_seconds"])
    return None


def maintenance_pending(session):
    if not session.current_window_id:
        return False
    run = session.project.maintenance_runs.filter(decision__window=session.current_window).first()
    if not run:
        return False
    session.run_id = run.public_id
    if (
        run.state == "awaiting_update" and session.policy.config.get("execution_mode") == "candidate_only"
        and not run.recipe.get("approval")
    ):
        session.wait_reason = "Waiting for Candidate approval."
        session.deadline_at = run.deadline_at
        return True
    if run.state in MaintenanceRun.ACTIVE_STATES:
        session.wait_reason = f"Waiting for CT maintenance ({run.state})."
        session.deadline_at = cutover_deadline(run) if run.state == "verifying_cutover" else run.deadline_at
        return True
    if (
        session.project.ct_outbox_events.filter(
            kind="cleanup-maintenance", aggregate_id=run.public_id, completed_at__isnull=True
        ).exists()
        or (run.training_job_id and run.training_job.status not in {"completed", "failed", "cancelled"})
        or (run.build_id and run.build.status not in {"ready", "failed", "cancelled"})
    ):
        session.wait_reason = "Waiting for CT maintenance cleanup."
        session.deadline_at = None
        return True
    return False


def window_pending(session):
    window = session.current_window
    if not window or window.verification.get("terminal") or window.status == "decided":
        return False
    if window.status == "collecting":
        session.wait_reason = "Waiting for CT evidence sealing."
    elif window.drift_run_id and window.drift_run.status in {"pending", "queued", "running"}:
        session.wait_reason = "Waiting for CT drift analysis."
        session.deadline_at = window.drift_run.execution_deadline_at or window.drift_run.dispatch_deadline_at
    else:
        session.wait_reason = "Waiting for B4 evaluation."
        decision = window.decisions.order_by("-evaluation_attempt").first()
        if decision and decision.action == "hold" and (review := decision.evidence.get("review_at")):
            session.deadline_at = parse_datetime(review)
    return True


def stop_pending(session, now):
    # B4 may reserve more items on earlier windows between Stop and its terminal decision.
    from apps.ct import candidate

    candidate.cancel(session)
    cancel_requests(session)
    session.wait_reason = ""
    session.deadline_at = session.budget.deadline_at
    if session.scenario_input_id and dataset_replay.stop_scoring(session, now):
        return True
    waiting = maintenance_pending(session) or window_pending(session)
    if session.feedback_until and session.feedback_until > now:
        in_flight = "Waiting for in-flight Replay work." if session.scenario_input_id else "Waiting for Evaluator delivery."
        session.wait_reason = (session.wait_reason + " " + in_flight).strip()
        session.deadline_at = session.feedback_until
        return True
    if not waiting:
        session.deadline_at = None
    return waiting


def progress(session):
    """Return the work to perform after releasing the Project lock."""
    window = session.current_window
    now = timezone.now()
    session.wait_reason = ""
    session.deadline_at = session.budget.deadline_at
    pending = None
    if session.scenario_input_id and session.state != "stopping" and not scenarios.allowed(session.project):
        session.state, session.error = "stopping", "Replay access revoked."
    if session.state != "stopping":
        requests = pending_requests(session)
        for request in requests.filter(expires_at__lte=now):
            release(request)
        if maintenance_pending(session):
            return False
        pending = requests.first()
        feeding = not window and session.state == "running" and not pending
        if session.scenario_input_id:
            if (
                session.policy.config.get("execution_mode") == "candidate_only"
                and session.project.maintenance_runs.filter(public_id=session.run_id, state="applied").exists()
            ):
                if not dataset_replay.stop_scoring(session, now):
                    session.state = "stopping"
                    settle(session, window, now)
                    session.state = "completed"
                return None
            if reason := dataset_replay.unavailable(session):
                session.state, session.error = "stopping", reason
            elif feeding:
                return prepare_scoring(session, now)
        else:
            try:
                if not session.project.owner.has_perm("experiments.control_replay"):
                    raise ValueError
                if pending or not window:
                    check_selection(session, verify_catalog=feeding or bool(pending))
                if feeding:
                    if session.project.maintenance_runs.filter(state__in=MaintenanceRun.ACTIVE_STATES).exists():
                        session.wait_reason = "Waiting for project maintenance."
                    else:
                        register(session)
                    return None
            except OSError:
                session.wait_reason = "Replay input unavailable. Retrying."
                if pending:
                    session.deadline_at = pending.expires_at
                return None
            except ValueError:
                session.error = INVALID_INPUT
                session.state = "stopping"

    if session.state == "stopping":
        if not stop_pending(session, now):
            settle(session, window, now)
    elif pending:
        session.wait_reason = "Waiting for requested feedback."
        session.deadline_at = pending.expires_at
        if (session.scenario_input_id
            and session.scenario_input.manifest["document"]["label_clock"]["mode"] == "never"):
            return None
        if session.feedback_until and session.feedback_until > now:
            return None
        # Cover the task time limit so duplicate deliveries cannot rotate each other's Evaluator token.
        session.feedback_until = now + timedelta(seconds=120)
        return "feedback"
    elif not window_pending(session):
        settle(session, window, now)
    return None


def prepare_scoring(session, now):
    scoring = dataset_replay.scoring_for(session)
    if not scoring or scoring.state in ("failed", "stopped"):
        session.state, session.error = "stopping", dataset_replay.stop_reason(scoring)
        session.wait_reason = "Reconciling outstanding Replay work."
        return None
    if session.next_window_at and session.next_window_at > now:
        session.wait_reason = "Waiting for the Replay window interval."
        return None
    start, end = dataset_replay.window_offsets(session)
    if not start <= scoring.cursor <= end:
        session.state, session.error = "stopping", "The scoring checkpoint is outside the current Replay window."
        return None
    if scoring.cursor == end:
        session.wait_reason = "Registering the scored Replay window."
        if not session.feedback_until or session.feedback_until <= now:
            session.feedback_until = now + timedelta(seconds=120)
            return "register"
        return None
    session.wait_reason = "Scoring the Replay window."
    if not scoring.lease_expires_at or scoring.lease_expires_at <= now:
        return scoring.public_id


def settle(session, window, now):
    if window:
        if window.status == "invalid" or window.evidence_issue:
            if session.state != "stopping":
                session.error = "CT rejected the replay evidence."
                session.state = "stopping"
        else:
            session.cursor += 1
            session.current_window = None
    if session.state == "stopping":
        session.state = "failed" if session.error else "stopped"
    elif session.cursor == session.total_windows:
        session.state = "completed"
    elif window and (
        (not session.scenario_input_id and not session.policy.is_active)
        or not session.budget.deadline_at or session.budget.deadline_at <= now
    ):
        session.state = "failed"
        session.error = INVALID_INPUT
    elif session.state == "pausing" or (window and session.pause_after_window):
        session.state = "paused"
    if session.state in REPLAY_TERMINAL:
        session.deadline_at = None
        if session.scenario_input_id:
            session.budget.status = "closed"
            session.budget.save(update_fields=["status", "updated_at"])
            matrix_ids = list(
                ReplayMatrixCell.objects.filter(session_id=session.pk)
                .exclude(matrix__state__in=MATRIX_TERMINAL)
                .values_list("matrix__public_id", flat=True)
            )
            for mid in matrix_ids:
                mid_str = str(mid)
                transaction.on_commit(lambda m=mid_str: reconcile_matrix.delay(m))


@transaction.atomic
def reconcile(session_id):
    project = (
        ModelProject.objects.select_for_update(no_key=True, of=("self",))
        .filter(
            replay_sessions__public_id=session_id,
            is_active=True,
            deletion_state="active",
        )
        .first()
    )
    if not project:
        return None
    session = (
        project.replay_sessions.select_related("policy", "budget", "current_window", "scenario_input")
        .defer("current_window__replay_keys")
        .get(public_id=session_id)
    )
    if session.state in REPLAY_TERMINAL:
        return None
    before = snapshot(session)
    work = progress(session)
    if snapshot(session) != before:
        session.version += 1
        session.save(
            update_fields=[
                "state",
                "cursor",
                "current_window",
                "latest_window_id",
                "run_id",
                "wait_reason",
                "error",
                "deadline_at",
                "feedback_until",
                "next_window_at",
                "version",
                "checked_at",
            ]
        )
    else:
        session.save(update_fields=["checked_at", "feedback_until"])
    return (session, work) if work else None


@shared_task(ignore_result=True, soft_time_limit=90, time_limit=110)
def reconcile_replay(session_id):
    if not settings.CT_ENABLED or not (claim := reconcile(session_id)):
        return
    session, work = claim
    if work not in ("feedback", "register"):
        score_session.delay(str(work))
        return

    updates = {}
    try:
        if work == "register":
            dataset_replay.register_window(session)
        elif session.scenario_input_id:
            dataset_replay.deliver_feedback(session, pending_requests(session).filter(expires_at__gt=timezone.now()))
        else:
            from .replay_input import deliver_feedback

            deliver_feedback(session)
    except (ValueError, OSError) as exc:
        updates = {"wait_reason": "Evaluator unavailable. Retrying."}
        if isinstance(exc, ValueError):
            updates = {"state": "stopping", "error": INVALID_INPUT, "wait_reason": "Reconciling outstanding CT work."}
    with transaction.atomic():
        # A late delivery error must never overwrite a stop or a newer window.
        ModelProject.objects.select_for_update(no_key=True).filter(pk=session.project_id).first()
        claimed = ReplaySession.objects.filter(pk=session.pk, feedback_until=session.feedback_until)
        if updates:
            claimed.filter(version=session.version).update(**updates, version=session.version + 1)
        claimed.update(feedback_until=None)


@shared_task(ignore_result=True, soft_time_limit=90, time_limit=110)
def reconcile_matrix(matrix_id):
    if not settings.CT_ENABLED:
        return
    next_cell_payload = None
    stop_session_payload = None
    with transaction.atomic():
        project = (
            ModelProject.objects.select_for_update(no_key=True, of=("self",))
            .filter(
                replay_matrices__public_id=matrix_id,
                is_active=True,
                deletion_state="active",
            )
            .first()
        )
        if not project:
            return
        matrix = project.replay_matrices.select_for_update().get(public_id=matrix_id)
        if matrix.state in MATRIX_TERMINAL:
            return

        now = timezone.now()
        if matrix.state != "stopping" and not scenarios.allowed(project):
            matrix.state = "stopping"
            matrix.version += 1
            matrix.save(update_fields=["state", "version", "updated_at"])
        running_cells = list(matrix.cells.select_related("session", "scenario_input").filter(state="running"))
        for cell in running_cells:
            if not cell.session_id:
                cell.state = "failed"
                cell.error = "Replay session was removed."
                cell.save(update_fields=["state", "error", "updated_at"])
                continue
            sess = cell.session
            if sess.state in REPLAY_TERMINAL:
                cell.state = "completed" if sess.state == "completed" else ("stopped" if sess.state == "stopped" else "failed")
                cell.error = sess.error or ("" if sess.state == "completed" else f"Replay ended with state '{sess.state}'.")
                if sess.state == "completed":
                    try:
                        cell.summary = matrix_service.summarize_session(sess)
                    except Exception:
                        logger.exception("Matrix summary failed for session %s", sess.public_id)
                        cell.summary = {}
                        cell.error = "Replay summary unavailable. Reopen the matrix to retry."
                cell.save(update_fields=["state", "error", "summary", "updated_at"])

        still_running = matrix.cells.select_related("session").filter(state="running").first()
        if matrix.state == "stopping":
            if still_running and still_running.session_id and still_running.session.state not in REPLAY_TERMINAL:
                if not scenarios.allowed(project):
                    transaction.on_commit(lambda: reconcile_replay.delay(str(still_running.session.public_id)))
                elif still_running.session.state != "stopping":
                    stop_session_payload = (
                        project.owner,
                        still_running.session.public_id,
                        still_running.session.version,
                        f"matrix-stop-{matrix.public_id}-{still_running.session.public_id}",
                    )
            else:
                matrix.cells.filter(state="queued").update(state="stopped", updated_at=now)
                matrix.state = "stopped"
                matrix.finished_at = now
                matrix.version += 1
                matrix.save(update_fields=["state", "finished_at", "version", "updated_at"])
        elif matrix.state == "pausing":
            if not still_running:
                matrix.state = "paused"
                matrix.version += 1
                matrix.save(update_fields=["state", "version", "updated_at"])
        elif matrix.state == "running" and not still_running:
            queued = matrix.cells.select_related("scenario_input").filter(state="queued").order_by("ordinal", "pk").first()
            if not queued:
                has_completed = matrix.cells.filter(state="completed").exists()
                has_failed = matrix.cells.filter(state="failed").exists()
                matrix.state = "completed" if has_completed or not has_failed else "failed"
                if matrix.state == "failed":
                    matrix.error = "All matrix cells failed."
                matrix.finished_at = now
                matrix.version += 1
                matrix.save(update_fields=["state", "error", "finished_at", "version", "updated_at"])
            elif not project.replay_sessions.exclude(state__in=REPLAY_TERMINAL).exists():
                next_cell_payload = (
                    project.owner, matrix.public_id, matrix.version, queued.public_id, queued.scenario_input.public_id
                )

    if stop_session_payload:
        owner, sid, sver, skey = stop_session_payload
        try:
            session_command(owner, sid, "stop", sver, skey)
        except Exception:
            pass
        return

    if next_cell_payload:
        owner, mid, mver, cell_id, scenario_id = next_cell_payload
        try:
            with transaction.atomic():
                project = ModelProject.objects.select_for_update(no_key=True, of=("self",)).filter(
                    replay_matrices__public_id=mid, is_active=True, deletion_state="active",
                ).first()
                if not project:
                    return
                cell = ReplayMatrixCell.objects.filter(
                    public_id=cell_id, state="queued", matrix__project=project,
                    matrix__state="running", matrix__version=mver,
                ).first()
                if not cell:
                    return
                created = dataset_replay.create(
                    owner,
                    {"scenario_id": str(scenario_id), "mode": "continuous", "rerun_of_session_id": None},
                    f"matrix-create-{mid}-{cell_id}-v{mver}",
                )
                session_obj = ReplaySession.objects.get(public_id=created["id"])
                session_command(owner, session_obj.public_id, "start", created["version"], f"matrix-start-{session_obj.public_id}")
                cell.session, cell.state, cell.error = session_obj, "running", ""
                cell.save(update_fields=["session", "state", "error", "updated_at"])
        except Exception as exc:
            ReplayMatrixCell.objects.filter(public_id=cell_id, state="queued").update(
                state="failed", error=str(exc)[:200], updated_at=timezone.now()
            )
            reconcile_matrix.delay(str(mid))


@shared_task(ignore_result=True, soft_time_limit=180, time_limit=240)
def run_scheduled_retention_cleanup():
    if not settings.CT_SELF_SERVICE_ENABLED:
        return
    from . import admin_service

    admin_service.run_retention_cleanup(None, dry_run=False)


@shared_task(ignore_result=True, soft_time_limit=1800, time_limit=1860)
def run_operator_resilience(execution_id):
    import tempfile
    from pathlib import Path

    from . import resilience_lab
    from .management.commands.import_resilience import publish
    from .models import ResilienceExecution, ResilienceRun
    from .resilience_k8s import Cluster
    from .resilience_runner import Attempt, TargetBusy, seal, target_lock

    with transaction.atomic():
        execution = (
            ResilienceExecution.objects.select_for_update()
            .select_related("project", "operator")
            .filter(public_id=execution_id)
            .first()
        )
        if not execution or execution.state != "queued":
            return
        if execution.stop_requested:
            execution.state = "stopped"
            execution.finished_at = timezone.now()
            execution.cleanup_verified = True
            execution.cleanup_note = "Stopped before execution started."
            execution.save(update_fields=["state", "finished_at", "cleanup_verified", "cleanup_note"])
            return
        execution.state = "running"
        execution.started_at = timezone.now()
        execution.save(update_fields=["state", "started_at"])

    result_run = None
    error = ""
    cleanup_ok = False
    final_state = "completed"
    try:
        with target_lock("rq2-lab"):
            setup, scenario, probe = resilience_lab.drive(execution.variant, Cluster)
            attempt = Attempt(
                project=execution.project,
                owner=execution.operator,
                variant=execution.variant,
                seed=execution.seed,
                revision=execution.revision,
                warmup=execution.warmup,
                probe=probe,
            )
            document = attempt.run(scenario, setup)
            with tempfile.TemporaryDirectory(prefix="rq2-operator-") as tmpdir:
                path, checksum = seal(document, Path(tmpdir))
                publish(path, checksum, execution.operator.public_id)
            result_run = ResilienceRun.objects.filter(checksum=checksum).first()
            residual = ModelProject.objects.filter(
                owner=execution.operator, name__startswith="rq2-lab-"
            ).exists()
            cleanup_ok = bool(document.get("invariants", {}).get("cleanup")) and not residual
            if document.get("outcome") != "passed":
                error = document.get("reason", "")[:256]
    except TargetBusy:
        final_state = "failed"
        error = "Another RQ2 case holds the rq2-lab target lock."
    except Exception as exc:
        final_state = "failed"
        error = f"{type(exc).__name__}: {exc}"[:256]

    with transaction.atomic():
        execution = ResilienceExecution.objects.select_for_update().get(public_id=execution_id)
        if execution.stop_requested and final_state == "completed":
            final_state = "stopped"
        execution.state = final_state
        execution.result_run = result_run
        execution.error = error
        execution.cleanup_verified = cleanup_ok
        if cleanup_ok:
            execution.cleanup_note = "Verified automatically via Attempt cleanup invariant."
        execution.finished_at = timezone.now()
        execution.save(
            update_fields=["state", "result_run", "error", "cleanup_verified", "cleanup_note", "finished_at"]
        )

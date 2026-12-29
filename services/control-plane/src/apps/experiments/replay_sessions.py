"""Project-serialized replay commands and public snapshots."""

from datetime import UTC
from functools import partial

from django.conf import settings
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import NotFound

from apps.catalog.models import ModelProject
from apps.ct.labeling import digest, receipt, release
from apps.ct.models import LabelRequest, MaintenanceRun
from common.api.exceptions import Conflict
from common.display_names import effective_display_name, is_default_display_name

from .models import REPLAY_TERMINAL, ReplaySession

SELECTION = (
    "episode_key",
    "model",
    "scenario",
    "variant",
    "seed",
    "checksum",
    "total_windows",
    "policy_version",
    "source_kind",
)


def projects(user):
    return ModelProject.objects.filter(owner=user, is_active=True, deletion_state="active")


def actions(session):
    if session.state == "ready":
        return ["advance", "stop"] if session.mode == "step" else ["start", "stop"]
    if session.state == "paused":
        return ["advance", "stop"] if session.mode == "step" else ["resume", "advance", "stop"]
    if session.state == "running":
        return ["pause", "stop"]
    return ["stop"] if session.state == "pausing" else []


def snapshot(session):
    data = {
        "id": str(session.public_id),
        "display_name": effective_display_name(session.display_name, session.public_id, "replay"),
        "is_default_name": is_default_display_name(session.display_name),
        "project_id": str(session.project.public_id),
        "mode": session.mode,
        "state": session.state,
        "version": session.version,
        "cursor": session.cursor,
        "total_windows": session.total_windows,
        "allowed_actions": actions(session),
        "wait_reason": session.wait_reason or None,
        "error": session.error or None,
        "deadline_at": session.deadline_at.astimezone(UTC).isoformat() if session.deadline_at else None,
        "window_id": str(session.latest_window_id) if session.latest_window_id else None,
        "run_id": str(session.run_id) if session.run_id else None,
    }
    if session.scenario_input_id:
        from .replay_report import identifier

        document = session.scenario_input.manifest["document"]
        return {
            **data,
            "deadline_at": data["deadline_at"].replace("+00:00", "Z") if data["deadline_at"] else None,
            "scenario_id": str(session.scenario_input.public_id),
            "scenario_display_name": effective_display_name(
                session.scenario_input.display_name, session.scenario_input.public_id, "scenario"
            ),
            "policy_revision_id": document["bindings"]["policy_revision_id"],
            "dataset_id": document["bindings"]["dataset_id"],
            "version_id": document["bindings"]["champion_version_id"],
            "report_id": str(identifier(session)) if session.state in REPLAY_TERMINAL else None,
            "execution_mode": document["execution_mode"],
            "execution": {"policy_id": str(session.policy.public_id), "episode_key": session.episode_key,
                          "budget_id": str(session.budget.public_id), "sample_id_scope": "session"},
            "run_number": session.run_number,
            "rerun_of_session_id": str(session.rerun_of_session_id) if session.rerun_of_session_id else None,
        }
    return {
        **data, **{field: getattr(session, field) for field in SELECTION},
        "project_name": session.project.name, "bundle_id": session.bundle_id,
    }


def catalog(project):
    from .replay_input import list_bundles

    return [item for item in list_bundles(project) if item["project_id"] == str(project.public_id)]


def configuration_issue(project, policy, budget, selection):
    if not settings.CT_ENABLED:
        return "Continuous Training is disabled."
    if not (settings.DRIFT_EXECUTION_WATCH_ENABLED and settings.TRAINING_EXECUTION_WATCH_ENABLED) or (
        settings.CT_GATE_BACKEND == "docker" and not settings.LOCAL_DEPLOYMENT_WATCH_ENABLED
    ):
        return "Enable execution watchers for B4 replay."
    if not policy or not policy.is_active or policy.version != selection["policy_version"]:
        return "The selected policy is no longer active."
    config = policy.config
    if (
        policy.policy_kind != "b4"
        or config.get("mode") != "replay"
        or config.get("episode") != selection["episode_key"]
        or config.get("model") != selection["model"]
        or not config.get("pilot_lock_sha256")
        or not config.get("automation_recipe")
    ):
        return "Configure a matching Pilot-locked B4 replay policy with automation."
    deployment = project.active_deployment
    if (
        not deployment
        or deployment.status != "succeeded"
        or deployment.version_id != config.get("champion_pk")
        or deployment.version.project_id != project.pk
        or deployment.version.deletion_requested
    ):
        return "The active Champion does not match the replay policy."
    if (
        not budget
        or budget.project_id != project.pk
        or budget.episode_key != selection["episode_key"]
        or budget.seed != selection["seed"]
        or budget.status != "open"
        or not budget.deadline_at
        or budget.deadline_at <= timezone.now()
    ):
        return "The episode budget is unavailable or expired."
    return None


def bundles(project):
    try:
        items = catalog(project)
    except (ValueError, OSError):
        return []
    if not items:
        return []
    policy = project.maintenance_policies.filter(is_active=True).first()
    budgets = {b.episode_key: b for b in project.label_budgets.all()}
    used = set(project.replay_sessions.filter(windows__isnull=False).values_list("episode_key", flat=True))
    busy = (
        project.replay_sessions.exclude(state__in=REPLAY_TERMINAL).exists()
        or project.maintenance_runs.filter(state__in=MaintenanceRun.ACTIVE_STATES).exists()
    )
    result = []
    for item in items:
        issue = configuration_issue(project, policy, budgets.get(item["episode_key"]), item)
        issues = list(item["issues"])
        if issue:
            issues.append(issue)
        if busy:
            issues.append("This project already has a replay or maintenance run in progress.")
        elif item["episode_key"] in used:
            issues.append("This episode already has replay evidence. Configure a new episode to run again.")
        result.append(
            {
                **{field: item[field] for field in SELECTION},
                "id": item["id"],
                "project_id": str(project.public_id),
                "project_name": project.name,
                "issues": issues,
            }
        )
    return result


@transaction.atomic
def create(user, data, key):
    project = get_object_or_404(projects(user).select_for_update(), public_id=data["project_id"])

    def apply():
        match = next((item for item in bundles(project) if item["id"] == data["bundle_id"]), None)
        if not match:
            raise NotFound()
        if (
            match["issues"]
            or match["checksum"] != data["checksum"]
            or match["episode_key"] != data["episode_key"]
            or match["policy_version"] != data["expected_version"]
            or match["total_windows"] < 1
        ):
            raise Conflict("The replay selection changed or is not ready.")
        policy = project.maintenance_policies.get(is_active=True)
        budget = project.label_budgets.get(episode_key=match["episode_key"])
        session = ReplaySession.objects.create(
            project=project,
            policy=policy,
            config_digest=digest(policy.config),
            budget=budget,
            bundle_id=match["id"],
            mode=data["mode"],
            deadline_at=budget.deadline_at,
            **{field: match[field] for field in SELECTION},
        )
        return snapshot(session)

    return receipt(project.pk, "replay", key, {**data, "project_id": str(project.public_id)}, apply)


def check_selection(session, *, verify_catalog=True):
    if session.scenario_input_id:
        from .dataset_replay import unavailable

        if reason := unavailable(session):
            raise ValueError(reason)
        return
    selection = {field: getattr(session, field) for field in SELECTION}
    issue = configuration_issue(session.project, session.policy, session.budget, selection)
    if (
        issue
        or session.policy.project_id != session.project_id
        or digest(session.policy.config) != session.config_digest
    ):
        raise ValueError
    if not verify_catalog:
        return
    for item in catalog(session.project):
        if (
            item["id"] == session.bundle_id
            and not item["issues"]
            and all(item[field] == value for field, value in selection.items())
        ):
            return
    raise ValueError


def pending_requests(session):
    return LabelRequest.objects.filter(
        window__replay_sessions=session,
        window__project=session.project,
        window__policy=session.policy,
        window__budget=session.budget,
        budget=session.budget,
        status="pending",
    ).order_by("expires_at", "pk")


def cancel_requests(session):
    for request in pending_requests(session):
        release(request, key=f"stop:{session.public_id}")


@transaction.atomic
def command(user, session_id, action, expected_version, key):
    from .scenarios import allowed
    from .tasks import reconcile_replay, stop_pending

    project = get_object_or_404(projects(user).select_for_update(of=("self",)), replay_sessions__public_id=session_id)
    session = project.replay_sessions.get(public_id=session_id)
    if session.scenario_input_id:
        if not allowed(project):
            raise NotFound()
    elif not user.has_perm("experiments.control_replay"):
        raise NotFound()

    def apply():
        if expected_version != session.version or action not in actions(session):
            raise Conflict("Refresh the replay before issuing this command.")
        if action == "stop":
            session.state = "stopping"
            if not stop_pending(session, timezone.now()):
                session.wait_reason = "Finishing replay stop."
        elif action == "pause":
            session.state = "pausing" if session.current_window_id else "paused"
            if session.state == "paused":
                session.wait_reason = ""
        else:
            try:
                check_selection(session)
            except (ValueError, OSError):
                raise Conflict("The pinned replay is no longer available.")
            session.state = "running"
            session.pause_after_window = action == "advance"
            session.wait_reason = "Waiting for the next window."
        session.version += 1
        session.save(
            update_fields=[
                "state",
                "pause_after_window",
                "wait_reason",
                "deadline_at",
                "run_id",
                "version",
                "checked_at",
            ]
        )
        transaction.on_commit(partial(reconcile_replay.delay, str(session_id)), robust=True)
        return snapshot(session)

    payload = {"id": str(session_id), "action": action, "expected_version": expected_version}
    return receipt(project.pk, "replay", key, payload, apply)

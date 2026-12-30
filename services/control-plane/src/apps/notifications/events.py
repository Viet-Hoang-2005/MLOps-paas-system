import logging
from functools import wraps
from math import isclose
from urllib.parse import urlencode

from django.db import transaction
from django.utils import timezone

from apps.notifications.delivery import create_notification
from apps.notifications.models import Notification
from common.display_names import effective_display_name

logger = logging.getLogger(__name__)


def _resource_name(resource, prefix: str) -> str:
    public_id = getattr(resource, "public_id", None)
    display_name = getattr(resource, "display_name", "") or ""
    if public_id is None:
        return display_name
    return effective_display_name(display_name, public_id, prefix)


def _status_label(status: str) -> str:
    return str(status or "").replace("_", " ").strip().capitalize()


def _owned_by_ct(resource):
    """CT reports its own runs, so their training jobs and staging deployments stay on the web."""
    return resource.maintenance_runs.exists()


def notify_training_result(job):
    """Safely notify project owner of a training job terminal state."""
    try:
        owner = job.owner
        if not owner:
            return
        level = (
            Notification.Level.SUCCESS
            if job.status == "completed"
            else Notification.Level.ERROR
            if job.status == "failed"
            else Notification.Level.WARNING
        )
        job_name = _resource_name(job, "training")
        workspace_name = _resource_name(job.workspace, "workspace")
        title = f"Training Job: {job_name} ({_status_label(job.status)})"[:255]
        message = f"Training job '{job_name}' in workspace '{workspace_name}' finished with status '{job.status}'."
        create_notification(
            user=owner,
            type=Notification.Type.TRAINING,
            level=level,
            title=title,
            message=message,
            link=f"/dashboard/training/workspaces/{job.workspace.public_id}/job/{job.public_id}",
            metadata={
                "job_id": str(job.public_id),
                "job_display_name": job_name,
                "workspace_id": str(job.workspace.public_id),
                "workspace_display_name": workspace_name,
                "status": job.status,
                "project_id": str(job.project.public_id) if job.project_id else None,
            },
            email=not _owned_by_ct(job),
            email_facts={
                "Project": job.project.name if job.project_id else "Not assigned",
                "Workspace": workspace_name,
                "Training Job": job_name,
                "Model type": job.model_flavor,
                "Status": job.status,
            },
        )
    except Exception as exc:
        logger.warning("Failed to dispatch training notification: %s", exc)


def notify_build_result(build):
    """Safely notify project owner of a model packaging build result."""
    try:
        owner = getattr(getattr(build, "project", None), "owner", None)
        if not owner:
            return
        is_success = build.status == "ready"
        level = Notification.Level.SUCCESS if is_success else Notification.Level.ERROR
        build_name = _resource_name(build, "build")
        title = f"Image Build: {build.project.name} · {build_name} ({_status_label(build.status)})"[:255]
        message = (
            f"Container image build '{build_name}' for model project '{build.project.name}' completed and is ready for deployment."
            if is_success
            else f"Container image build '{build_name}' for model project '{build.project.name}' failed: {build.error_message or 'Build failed'}."
        )
        create_notification(
            user=owner,
            type=Notification.Type.BUILD,
            level=level,
            title=title,
            message=message,
            link=f"/dashboard/projects/{build.project.public_id}/deployment",
            metadata={
                "build_id": str(build.public_id),
                "build_display_name": build_name,
                "status": build.status,
                "project_id": str(build.project.public_id),
            },
        )
    except Exception as exc:
        logger.warning("Failed to dispatch build notification: %s", exc)


def notify_deployment_result(deployment):
    """Safely notify project owner of a model deployment status change."""
    try:
        owner = getattr(getattr(getattr(deployment, "version", None), "project", None), "owner", None)
        if not owner:
            return
        is_success = deployment.status == "succeeded"
        level = Notification.Level.SUCCESS if is_success else Notification.Level.ERROR
        project = deployment.version.project
        deploy_name = _resource_name(deployment, "deploy")
        build_public_id = getattr(getattr(deployment, "build", None), "public_id", None)
        title = f"Endpoint Deployment: {project.name} · {deploy_name} ({_status_label(deployment.status)})"[:255]
        message = (
            f"Deployment '{deploy_name}' for model '{project.name}' (version {deployment.version.version}) is now online and serving traffic."
            if is_success
            else f"Deployment '{deploy_name}' for model '{project.name}' failed: {deployment.error_message or 'Deployment failed'}."
        )
        create_notification(
            user=owner,
            type=Notification.Type.DEPLOYMENT,
            level=level,
            title=title,
            message=message,
            link=f"/dashboard/projects/{project.public_id}/deployment",
            metadata={
                "deployment_id": str(deployment.public_id),
                "deployment_display_name": deploy_name,
                **({"build_id": str(build_public_id)} if build_public_id else {}),
                "status": deployment.status,
                "project_id": str(project.public_id),
            },
            email=not _owned_by_ct(deployment),
            email_facts={
                "Project": project.name,
                "Deployment": deploy_name,
                "Version": deployment.version.version,
                "Status": deployment.status,
            },
        )
    except Exception as exc:
        logger.warning("Failed to dispatch deployment notification: %s", exc)


def notify_drift_result(run):
    """Safely notify project owner of a data drift evaluation result."""
    try:
        project = getattr(getattr(getattr(run, "monitor", None), "version", None), "project", None)
        owner = getattr(project, "owner", None)
        if not owner:
            return
        monitor = run.monitor
        monitor_public_id = getattr(monitor, "public_id", None)
        monitor_name = _resource_name(monitor, "monitor")
        run_name = _resource_name(run, "drift")
        if run.has_drift:
            drift_status = "drift_detected"
            status_label = "Drift detected"
            title = (
                f"Drift Monitoring: {project.name} · {monitor_name} · job · {run_name} ({status_label})"
                if monitor_name
                else f"Drift Monitoring: {project.name} · job · {run_name} ({status_label})"
            )[:255]
            message = (
                f"Drift run '{run_name}' on monitor '{monitor_name}' detected data drift for model '{project.name}' (drift score: {run.drift_score}). Consider reviewing drift metrics and retraining."
                if monitor_name
                else f"Drift run '{run_name}' detected data drift for model '{project.name}' (drift score: {run.drift_score}). Consider reviewing drift metrics and retraining."
            )
            level = Notification.Level.WARNING
        elif run.status == "completed":
            drift_status = "healthy"
            status_label = "Healthy"
            title = (
                f"Drift Monitoring: {project.name} · {monitor_name} · job · {run_name} ({status_label})"
                if monitor_name
                else f"Drift Monitoring: {project.name} · job · {run_name} ({status_label})"
            )[:255]
            message = (
                f"Drift run '{run_name}' on monitor '{monitor_name}' for model '{project.name}' completed with no significant drift detected."
                if monitor_name
                else f"Drift run '{run_name}' for model '{project.name}' completed with no significant drift detected."
            )
            level = Notification.Level.SUCCESS
        else:
            return
        create_notification(
            user=owner,
            type=Notification.Type.DRIFT,
            level=level,
            title=title,
            message=message,
            link=f"/dashboard/projects/{project.public_id}/monitoring",
            metadata={
                "run_id": str(run.public_id),
                "run_display_name": run_name,
                **({"monitor_id": str(monitor_public_id)} if monitor_public_id else {}),
                **({"monitor_display_name": monitor_name} if monitor_name else {}),
                "status": drift_status,
                "has_drift": run.has_drift,
                "score": run.drift_score,
                "project_id": str(project.public_id),
            },
            email=bool(run.has_drift) and not monitor.ct_managed,
            email_facts={
                "Project": project.name,
                **({"Monitor": monitor_name} if monitor_name else {}),
                "Drift Run": run_name,
                "Version": monitor.version.version,
                "Drift score": run.drift_score,
            },
        )
    except Exception as exc:
        logger.warning("Failed to dispatch drift notification: %s", exc)


def notify_project_created(project):
    """Safely notify user that a new model project was created."""
    try:
        owner = getattr(project, "owner", None)
        if not owner:
            return
        create_notification(
            user=owner,
            type=Notification.Type.PROJECT,
            level=Notification.Level.SUCCESS,
            title=f"Model Project: {project.name} (Created)"[:255],
            message=f"Model project '{project.name}' has been created successfully.",
            link="/dashboard/projects",
            metadata={"project_id": str(project.public_id), "action": "created", "status": "created"},
        )
    except Exception as exc:
        logger.warning("Failed to dispatch project created notification: %s", exc)


def notify_project_metadata_updated(project):
    """Safely notify user that model project metadata was updated."""
    try:
        owner = getattr(project, "owner", None)
        if not owner:
            return
        create_notification(
            user=owner,
            type=Notification.Type.PROJECT,
            level=Notification.Level.INFO,
            title=f"Model Project: {project.name} (Metadata updated)"[:255],
            message=f"Metadata for model project '{project.name}' (Name, Description, Access mode) has been updated.",
            link="/dashboard/projects",
            metadata={"project_id": str(project.public_id), "action": "metadata_updated", "status": "metadata_updated"},
        )
    except Exception as exc:
        logger.warning("Failed to dispatch project metadata updated notification: %s", exc)


def notify_project_preview_updated(project):
    """Safely notify user that model preview configuration was updated."""
    try:
        owner = getattr(project, "owner", None)
        if not owner:
            return
        create_notification(
            user=owner,
            type=Notification.Type.PROJECT,
            level=Notification.Level.INFO,
            title=f"Model Project: {project.name} (Preview updated)"[:255],
            message=f"Model preview configuration for '{project.name}' has been updated.",
            link="/dashboard/projects",
            metadata={"project_id": str(project.public_id), "action": "preview_updated", "status": "preview_updated"},
        )
    except Exception as exc:
        logger.warning("Failed to dispatch project preview updated notification: %s", exc)


def notify_project_deleted(project):
    """Safely notify user that a model project deletion was requested."""
    try:
        owner = getattr(project, "owner", None)
        if not owner:
            return
        create_notification(
            user=owner,
            type=Notification.Type.PROJECT,
            level=Notification.Level.WARNING,
            title=f"Model Project: {project.name} (Deleted)"[:255],
            message=f"Model project '{project.name}' has been deleted and its resources are queued for cleanup.",
            link="/dashboard/projects",
            # Not "project_id": cleanup removes the notifications of the Project, and this one must outlive it.
            metadata={"deleted_project_id": str(project.public_id), "action": "deleted", "status": "deleted"},
            email=True,
            email_facts={
                "Project": project.name,
                "Requested at": f"{timezone.now():%Y-%m-%d %H:%M} UTC",
            },
        )
    except Exception as exc:
        logger.warning("Failed to dispatch project deleted notification: %s", exc)


def _report_safely(notify):
    """Report an event inside the caller's transaction without ever changing the outcome of that transaction."""

    @wraps(notify)
    def wrapper(*args, **kwargs):
        try:
            with transaction.atomic():
                notify(*args, **kwargs)
        except Exception as exc:
            logger.warning("Failed to dispatch %s: %s", notify.__name__, type(exc).__name__)

    return wrapper


@_report_safely
def notify_version_deleted(version):
    """Safely notify the project owner that a model version is being deleted."""
    project = version.project
    create_notification(
        user=project.owner,
        type=Notification.Type.PROJECT,
        level=Notification.Level.WARNING,
        title=f"Model Version: {project.name} · v{version.version} (Deleted)"[:255],
        message=f"Version {version.version} of '{project.name}' has been deleted and its resources are queued for cleanup.",
        link=f"/dashboard/projects/{project.public_id}/versions",
        metadata={"project_id": str(project.public_id), "action": "version_deleted", "status": "deleted"},
        email=True,
        email_facts={"Project": project.name, "Version": version.version},
    )


def _create_ct(project, event_key, *, level, status, title, message, tab, facts=(), checks=(), run=None):
    query = {"tab": tab, **({"id": str(run.public_id)} if run else {})}
    run_meta = (
        {"ct_run_id": str(run.public_id), "ct_run_display_name": _resource_name(run, "maintenance")}
        if run
        else {}
    )
    create_notification(
        user=project.owner,
        type=Notification.Type.ALERT,
        level=level,
        title=title[:255],
        message=message,
        link=f"/dashboard/projects/{project.public_id}/ct?{urlencode(query)}",
        metadata={
            "project_id": str(project.public_id),
            "event_key": event_key,
            "status": status,
            "email": {"facts": [["Project", project.name], *facts], "checks": list(checks)},
            **run_meta,
        },
        email=True,
    )


def _run_facts(run, labels=("Champion", "Candidate")):
    config = run.decision.policy.config
    return [
        ["Maintenance Run", _resource_name(run, "maintenance")],
        ["Mode", "Replay" if config.get("mode") == "replay" else "Live"],
        [labels[0], f"version {run.expected_champion.version}"],
        *([[labels[1], f"version {run.candidate.version}"]] if run.candidate else []),
    ]


def _gate_checks(review, limits):
    """The four Gate conditions, in the order and with the tolerance of ct_statistics.verdict."""
    if review.candidate_value is None:
        return []
    old, new = review.historical_result["champion"], review.historical_result["candidate"]
    metric = review.metric_name or "Primary metric"
    rows = [
        (f"C1 {metric}, current data", review.champion_value, review.candidate_value, "minimum_primary_improvement"),
        (f"C2 {metric}, historical data", old["primary"], new["primary"], "historical_max_primary_loss"),
        ("C3 Recall, historical data", old["recall"], new["recall"], "historical_max_recall_loss"),
        ("C4 Brier score, historical data", old["brier"], new["brier"], "historical_max_brier_increase"),
    ]
    checks = []
    for name, champion, candidate, key in rows:
        limit, difference = limits[key], candidate - champion
        maximum = key == "historical_max_brier_increase"
        bound = -limit if key in ("historical_max_primary_loss", "historical_max_recall_loss") else limit
        ok = (difference < bound if maximum else difference > bound) or isclose(difference, bound, rel_tol=0, abs_tol=1e-12)
        digits = 4
        while not ok and round(difference, digits) == round(bound, digits):
            digits += 1
        rule = f"{'at most' if maximum else 'at least'} {bound:+.{digits}f}"
        checks.append([
            name, f"{champion:.{digits}f}", f"{candidate:.{digits}f}", f"{difference:+.{digits}f}", rule,
            "Pass" if ok else "Fail",
        ])
    return checks


@_report_safely
def notify_ct_gate_result(run):
    """Report the Evaluation Gate verdict that compares the Candidate with the Champion."""
    from apps.ct import publication
    from apps.ct.models import EvaluationGate

    review = EvaluationGate.objects.select_related("candidate", "champion").get(run_id=run.pk)
    if review.status == "pass":
        level = Notification.Level.SUCCESS
        if publication.stops_at_candidate(run):
            message = "The Candidate passed. This project stops here, so the Champion keeps serving."
        elif publication.manual(run):
            message = "The Candidate passed. It replaces the Champion only after you approve it."
        else:
            message = "The Candidate passed. The platform will switch traffic to it and watch its health."
    elif review.status == "fail":
        level = Notification.Level.WARNING
        message = f"The Candidate did not pass ({review.reason}). The Champion keeps serving."
    else:
        level = Notification.Level.WARNING if review.status == "hold" else Notification.Level.ERROR
        message = f"The Gate could not compare the models ({review.reason}). The Champion keeps serving."
    run_name = _resource_name(run, "maintenance")
    _create_ct(
        run.project, f"gate:{run.public_id}", run=run, tab="runs", level=level,
        status=f"gate_{review.status}",
        title=(
            f"Continuous Training: {run.project.name} · Evaluation Gate · job · {run_name} "
            f"({_status_label(review.status)})"
        ),
        message=f"Run '{run_name}': {message}", facts=_run_facts(run),
        checks=_gate_checks(review, run.decision.policy.config.get("gate_limits", {})),
    )


@_report_safely
def notify_ct_approval_needed(run):
    run_name = _resource_name(run, "maintenance")
    deadline = [["Approve before", f"{run.deadline_at:%Y-%m-%d %H:%M} UTC"]] if run.deadline_at else []
    _create_ct(
        run.project, f"approval:{run.public_id}", run=run, tab="runs", level=Notification.Level.WARNING,
        status="approval_needed",
        title=(
            f"Continuous Training: {run.project.name} · Candidate v{run.candidate.version} "
            f"· job · {run_name} (Approval needed)"
        ),
        message=f"Run '{run_name}': The Candidate is ready. Approve it to replace the Champion, or reject it to keep the Champion.",
        facts=[*_run_facts(run), *deadline],
    )


@_report_safely
def notify_ct_run_finished(run):
    """Report an outcome the owner did not cause and has not already read in the Gate notification."""
    from apps.ct.models import EvaluationGate

    name = run.project.name
    run_name = _resource_name(run, "maintenance")
    if run.state == "applied":
        labels = ("Previous Champion", "Champion")
        level, status = Notification.Level.SUCCESS, "applied"
        title = (
            f"Continuous Training: {name} · Champion v{run.candidate.version} "
            f"· job · {run_name} (Applied)"
        )
        message = (
            f"Run '{run_name}': Version {run.candidate.version} stayed healthy after the switch "
            f"and replaced version {run.expected_champion.version} as Champion."
        )
    elif run.state == "rolled_back" and run.error_message != "manual_rollback":
        labels = ("Restored Champion", "Failed Candidate")
        level, status = Notification.Level.ERROR, "rolled_back"
        title = (
            f"Continuous Training: {name} · Champion v{run.expected_champion.version} "
            f"· job · {run_name} (Rolled back)"
        )
        message = (
            f"Run '{run_name}': Version {run.candidate.version} was unhealthy after the switch ({run.error_message}). "
            f"Version {run.expected_champion.version} is serving again as Champion."
        )
    elif run.error_message == "rollback_target_unavailable":
        labels = ("Unavailable Champion", "Unhealthy Candidate")
        level, status = Notification.Level.ERROR, "rollback_failed"
        title = f"Continuous Training: {name} · Rollback · job · {run_name} (Action needed)"
        message = (
            f"Run '{run_name}': Version {run.candidate.version} is unhealthy and the previous Champion "
            f"(version {run.expected_champion.version}) is unavailable. Check the deployment now."
        )
    elif run.state in ("failed", "expired"):
        labels = ("Champion", "Candidate")
        if EvaluationGate.objects.filter(run_id=run.pk, status__in=("fail", "hold", "error")).exists():
            return
        level, status = Notification.Level.ERROR, run.state
        title = f"Continuous Training: {name} · Run · job · {run_name} ({_status_label(run.state)})"
        message = f"Run '{run_name}' ended before the Champion could change ({run.error_message}). The Champion keeps serving."
    else:
        return
    _create_ct(
        run.project, f"run:{run.public_id}", run=run, tab="runs", level=level, status=status, title=title, message=message,
        facts=_run_facts(run, labels),
    )


@_report_safely
def notify_ct_labels_needed(window, key, purpose, count, deadline):
    project = window.project
    _create_ct(
        project, f"labels:{window.public_id}:{key}", tab="labels", level=Notification.Level.WARNING,
        status="labels_needed",
        title=f"Continuous Training: {project.name} · Labels (Needed)",
        message="Continuous training is waiting for labels. Without them it holds and the Champion keeps serving.",
        facts=[["Purpose", purpose], ["Samples", str(count)], ["Label before", f"{deadline:%Y-%m-%d %H:%M} UTC"]],
    )

import logging

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from apps.catalog.models import DatasetReference
from apps.catalog.projects.deletion import (
    _ct_writes_in_progress,
    check_replay_protection,
    stop_project_replay,
)
from apps.ct import models as ct
from apps.ct.labeling import project_lock
from apps.drift.models import DriftMonitor
from apps.drift.monitors.deletion import cleanup_drift_monitor
from apps.production.models import PredictionRecord
from common.api.exceptions import Conflict
from common.telemetry.logging import record_transition
from infrastructure.storage import S3Storage
from infrastructure.storage.paths import project_prefix

logger = logging.getLogger(__name__)


def _check_reset_guards(project) -> None:
    if project.deletion_state != "active":
        raise Conflict("This project is already being deleted.")
    try:
        check_replay_protection(project)
    except ValidationError as exc:
        detail = exc.detail.get("project") if isinstance(exc.detail, dict) else exc.detail
        message = str(detail[0] if isinstance(detail, list) else detail)
        raise Conflict(message) from None
    if ct.MaintenanceRun.objects.filter(project=project, state__in=ct.MaintenanceRun.ACTIVE_STATES).exists():
        raise Conflict(
            "An active continuous training maintenance run is in progress. "
            "Wait for it to finish before deleting CT data."
        )
    if _ct_writes_in_progress(project) or project.replay_sessions.filter(feedback_until__gt=timezone.now()).exists():
        raise Conflict("Continuous training background work is in progress. Wait a moment and retry.")


def reset_project_ct(project, *, storage=None) -> dict:
    """Delete all CT configuration, policies, lineage, replay, and scoring history for a project.

    Preserves the ModelProject, registered ModelVersions, Deployments, Builds, TrainingJobs,
    PredictionRecords, user-managed DriftMonitors, and uploaded Datasets (while releasing
    DatasetReference locks and ModelVersion PROTECT references).
    """
    storage = storage or S3Storage()

    with transaction.atomic():
        locked = project_lock(project.pk)
        _check_reset_guards(locked)
        if not stop_project_replay(locked):
            raise Conflict("Continuous training background work is in progress. Wait a moment and retry.")
        ct_monitors = list(
            DriftMonitor.objects.filter(version__project=locked, ct_managed=True)
            .select_related("version__project__owner")
        )
        ct_prefix = f"{project_prefix(locked.owner.tenant_id, locked.public_id)}/ct/"

    for monitor in ct_monitors:
        cleanup_drift_monitor(monitor, storage=storage)

    with transaction.atomic():
        locked = project_lock(project.pk)
        _check_reset_guards(locked)

        # Delete Replay, Matrix, and Scoring records first (before policies, budgets, and scenarios).
        locked.replay_matrices.all().delete()
        locked.replay_sessions.all().delete()
        locked.replay_scenarios.all().delete()
        locked.scoring_sessions.all().delete()

        # Delete CT lineage in reverse FK-dependency order (respecting all PROTECT constraints).
        ct.EvaluationGate.objects.filter(run__project=locked).delete()
        ct.MaintenanceRun.objects.filter(project=locked).delete()
        ct.MaintenanceDecision.objects.filter(window__project=locked).delete()
        ct.Feedback.objects.filter(prediction__project=locked).delete()
        ct.LabelLedgerEntry.objects.filter(budget__project=locked).delete()
        ct.LabelRequest.objects.filter(window__project=locked).delete()
        ct.EvidenceWindow.objects.filter(project=locked).delete()
        PredictionRecord.all_objects.filter(project=locked, replay_session_id__isnull=False).delete()
        ct.CTServingPeriod.objects.filter(policy__project=locked).delete()
        locked.ct_outbox_events.all().delete()
        locked.ct_command_receipts.all().delete()
        ct.DatasetSnapshot.objects.filter(project=locked).delete()
        ct.LabelBudget.objects.filter(project=locked).delete()
        ct.MaintenancePolicy.objects.filter(project=locked).delete()
        locked.training_recipes.all().delete()

        # Delete self-service CT configuration revisions and baselines.
        locked.baseline_runs.all().delete()
        locked.config_revisions.all().delete()

        # Release dataset locks so uploaded Datasets are preserved and freely deletable.
        DatasetReference.objects.filter(dataset__project=locked).delete()

        # Delete CT-managed drift monitors (user-managed monitors remain untouched).
        DriftMonitor.objects.filter(version__project=locked, ct_managed=True).delete()

        record_transition(locked, "ct_reset")

    try:
        storage.delete_prefix(ct_prefix)
    except Exception:
        logger.warning("Failed to delete S3 CT prefix %s after CT reset", ct_prefix, exc_info=True)

    return {"deleted": True}

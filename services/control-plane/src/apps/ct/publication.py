"""Atomic CT routing changes and bounded post-cutover verification."""

import csv
import io
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.ct.datasets import csv_reader, read, store
from apps.ct.evidence import event_is_current
from apps.ct.gate import descriptor
from apps.ct.labeling import digest, enqueue, project_lock
from apps.ct.models import DatasetSnapshot, MaintenancePolicy, MaintenanceRun
from apps.deployment.models import Deployment
from apps.deployment.serving.rollout_tasks import _sync_ct_champion, claim_deployment_stop
from apps.notifications import events
from ct_statistics import fit_atc
from infrastructure.execution import deployment_backend
from infrastructure.storage.paths import project_prefix

MAX_PROBE_GAP = timedelta(seconds=60)


def prepare_baseline(run, result, storage):
    config = run.decision.policy.config
    target = descriptor(run.deployment, storage)
    prefix = f"{project_prefix(run.project.owner.tenant_id, run.project.public_id)}/ct/runs/{run.public_id}/baseline"
    inputs = run.recipe["prepared"] if self_service(run) else run.recipe["inputs"]
    reference = csv_reader(read(storage, inputs["reference"]), [*config["features"], "Label"])
    output = io.StringIO(newline="")
    writer = csv.DictWriter(output, [*config["features"], "prediction"], lineterminator="\n")
    writer.writeheader()
    rows, errors = 0, 0
    for row, prediction in zip(reference, result["predictions"], strict=True):
        label = config["class_mapping"][str(prediction)]
        errors += row.pop("Label") != label
        writer.writerow({**row, "prediction": label})
        rows += 1
    if not rows or errors != result["reference_errors"]:
        raise ValueError("Candidate Reference result does not match its sealed labels.")
    reference = store(storage, prefix, "reference.csv", output.getvalue().encode(), "text/csv")
    calibration_source = csv_reader(read(storage, inputs["calibration"]), [*config["features"], "Label"])
    pins = {}
    if live_self_service(run):
        from apps.ctconfig.bindings import version_capabilities
        from apps.ct.datasets import candidate_snapshot

        pins, available = version_capabilities(run.candidate, candidate_snapshot(run))
        if not {"input_schema_match", "class_mapping_match", "threshold"} <= available:
            raise ValueError("Candidate does not match the sealed dataset contract.")
        if pins["threshold"] != target["threshold"] or pins["calibration_version"] != target["calibration"]:
            raise ValueError("Candidate calibration changed while preparing the baseline.")
    calibration = result["calibration"]
    output = io.StringIO(newline="")
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(["probability", "label"])
    for row, (probability, label) in zip(calibration_source, calibration, strict=True):
        if type(probability) not in (float, int) or not 0 <= probability <= 1 or row["Label"] != config["class_mapping"][str(label)]:
            raise ValueError("Candidate Calibration result does not match its sealed input.")
        writer.writerow([probability, label])
    if {label for _, label in calibration} != {0, 1}:
        raise ValueError("Candidate Calibration needs both classes.")
    saved = store(storage, prefix, "calibration.csv", output.getvalue().encode(), "text/csv")
    return {
        "reference": {**reference, "rows": rows}, "calibration": {**saved, "rows": len(calibration)},
        "reference_errors": {"rows": rows, "errors": errors}, "threshold": target["threshold"],
        "calibration_version": target["calibration"], "atc_threshold": fit_atc(calibration, target["threshold"]),
        **pins,
    }


def finish(run, state, reason=""):
    run.state = state
    run.error_message = reason
    run.completed_at = timezone.now()
    run.save(update_fields=["state", "error_message", "completed_at", "updated_at"])
    enqueue(run.project_id, "cleanup-maintenance", run.public_id)
    events.notify_ct_run_finished(run)
    return True


def point(project, deployment, *, invalidate_baselines=True):
    project.active_deployment = deployment
    project.save(update_fields=["active_deployment", "updated_at"])
    _sync_ct_champion(project, invalidate_baselines=invalidate_baselines)


def self_service(run):
    config = run.decision.policy.config
    return config.get("origin") == "self_service" or config.get("execution_mode") == "candidate_only"


def live_self_service(run):
    return self_service(run) and run.decision.policy.config.get("mode") == "live"


def stops_at_candidate(run):
    return self_service(run) and run.decision.policy.config.get("cutover_mode") == "stop_at_candidate"


def manual(run):
    config = run.decision.policy.config
    if config.get("execution_mode") == "candidate_only":
        return config.get("cutover_mode") == "manual_approval"
    return config.get("origin") == "self_service" and config.get("mode") == "live" and config.get("cutover_mode") == "manual_approval"


def self_service_live_auto(run):
    config = run.decision.policy.config
    return config.get("origin") == "self_service" and config.get("mode") == "live" and config.get("cutover_mode") == "automatic"


def revision_current(project, run):
    config = run.decision.policy.config
    return project.config_revisions.filter(
        public_id=config["revision_id"], state="published", checksum=config["pilot_lock_sha256"],
    ).exists()


def passed_staging(run, deployment):
    gate = getattr(run, "evaluation_gate", None)
    return (
        gate is not None and gate.status == "pass" and gate.candidate_id == run.candidate_id
        and gate.champion_id == run.expected_champion_id and deployment is not None
        and deployment.version_id == run.candidate_id and deployment.status == "succeeded"
        and deployment.is_staging and not deployment.version.deletion_requested
    )


def expected(project, run):
    return (
        project.active_deployment_id is not None and project.active_deployment_id == run.expected_deployment_id
        and project.active_deployment.status == "succeeded"
        and project.active_deployment.version_id == run.expected_champion_id
        and (run.decision.policy.is_active or (run.recipe.get("session_id") and project.replay_sessions.filter(
            policy_id=run.decision.policy_id, public_id=run.recipe["session_id"],
        ).exclude(state__in=("stopping", "stopped", "failed")).exists()))
    )


@transaction.atomic
def cutover(event, run):
    project = project_lock(run.project_id)
    run = MaintenanceRun.objects.select_for_update().get(pk=run.pk)
    if not project.is_active or project.deletion_state != "active" or not event_is_current(event):
        return True
    if run.state != "awaiting_update":
        return True
    if not expected(project, run):
        return finish(run, "superseded", "expected_champion_changed")
    if self_service(run):
        from apps.ct import recipes
        from apps.ct.candidate import plan_allows

        if not recipes.enabled(project) or not plan_allows(project, run.decision.policy):
            return finish(run, "held", "candidate_execution_disabled")
        if not manual(run) and not self_service_live_auto(run):
            return finish(run, "held", "cutover_not_allowed")
    if manual(run):
        approval = run.recipe.get("approval", {})
        if (
            not recipes.enabled(project) or approval.get("owner_id") != str(project.owner.public_id)
            or not revision_current(project, run)
        ):
            return finish(run, "superseded", "approval_or_revision_changed")
        if run.deadline_at and run.deadline_at <= timezone.now():
            return finish(run, "expired", "episode_deadline_exceeded")
    elif self_service_live_auto(run):
        if not project.owner.has_perm("ct.auto_cutover") or not revision_current(project, run):
            return finish(run, "superseded", "approval_or_revision_changed")
        run.recipe = {**run.recipe, "cutover_source": "automatic"}
        run.save(update_fields=["recipe", "updated_at"])
    deployment = Deployment.objects.select_for_update(of=("self",)).select_related("version", "endpoint").get(pk=run.deployment_id)
    if not passed_staging(run, deployment) or (not run.recipe.get("session_id") and not run.candidate_baseline):
        return finish(run, "failed", "cutover_requirements_changed")
    if live_self_service(run):
        from apps.ctconfig.bindings import KINDS

        current_pins = dict(deployment.version.artifacts.filter(kind__in=KINDS).values_list("kind", "checksum"))
        if current_pins != run.candidate_baseline.get("artifact_checksums"):
            return finish(run, "failed", "candidate_baseline_changed")
    run.previous_deployment_id = project.active_deployment_id
    run.cutover_at = timezone.now()
    run.state = "verifying_cutover"
    run.save(update_fields=["previous_deployment", "cutover_at", "state", "updated_at"])
    deployment.is_staging = False
    deployment.save(update_fields=["is_staging", "updated_at"])
    deployment.endpoint.public_url = f"{settings.MODEL_SERVER_PUBLIC_URL}/model-versions/{deployment.version.public_id}"
    deployment.endpoint.save(update_fields=["public_url", "updated_at"])
    point(project, deployment, invalidate_baselines=False)
    run.step_attempts.get_or_create(
        step="update", attempt_number=1, defaults={"backend": "control-plane", "idempotency_key": f"{run.public_id}/update/1",
                                                 "status": "succeeded", "completed_at": run.cutover_at},
    )
    enqueue(project.pk, "invalidate-cutover", run.public_id)
    return False


def probe_gateway(run):
    import requests
    from apps.auth.sessions.serializers import _KeyIdAccessToken

    token = _KeyIdAccessToken.for_user(run.project.owner)
    token["tenant_id"] = str(run.project.owner.tenant_id)
    token.set_exp(lifetime=timedelta(seconds=30))
    response = requests.get(
        f"{settings.MODEL_SERVER_INTERNAL_URL}/projects/{run.project.public_id}/champion/health",
        headers={"Authorization": f"Bearer {token}"}, timeout=(3, 10), allow_redirects=False,
    )
    payload = response.json()
    return (
        response.ok and isinstance(payload, dict) and payload.get("model_loaded") is True
        and payload.get("project_id") == str(run.project.public_id)
        and payload.get("model_version_id") == str(run.candidate.public_id)
    )


def runtime_healthy(deployment):
    return deployment.status == "succeeded" and bool(deployment_backend(deployment.backend).health(deployment)[0])


def probe(event, run):
    if run.project.active_deployment_id != run.deployment_id:
        return apply_observation(event, run, False, False)
    try:
        healthy = runtime_healthy(run.deployment) and probe_gateway(run)
    except (OSError, ValueError, ConnectionError, TimeoutError):
        healthy = False
    if live_self_service(run) and (not run.decision.policy.is_active or not revision_current(run.project, run)):
        healthy = False
    since = run.unhealthy_since
    timeout = run.decision.policy.config["operations"]["recovery_timeout_seconds"]
    eligible = not healthy and since and timezone.now() >= since + timedelta(seconds=timeout)
    previous_ok = bool(eligible and run.previous_deployment_id and runtime_healthy(run.previous_deployment))
    return apply_observation(event, run, healthy, previous_ok)


def activate_baseline(project, run):
    old = run.decision.policy
    prepared = run.candidate_baseline
    config = {**old.config, "champion_pk": run.candidate_id}
    for role in ("reference", "calibration"):
        ref = prepared[role]
        snapshot = DatasetSnapshot.objects.create(
            project=project, role=role, manifest_uri=ref["uri"], manifest_checksum=ref["sha256"],
            schema_checksum=old.config["pilot_model"]["champion"]["feature_schema_sha256"],
            row_count=ref["rows"], sealed_at=timezone.now(), metadata={"champion_id": str(run.candidate.public_id)},
        )
        config.update({f"{role}_pk": snapshot.pk, f"{role}_id": str(snapshot.public_id)})
    config.update({key: prepared[key] for key in ("reference_errors", "threshold", "calibration_version", "atc_threshold")})
    config["baseline_sha256"] = digest(prepared)
    if live_self_service(run):
        publish_live_baseline(project, run, config, prepared)
    old.is_active = False
    old.save(update_fields=["is_active", "updated_at"])
    last = project.maintenance_policies.order_by("-version").values_list("version", flat=True).first()
    MaintenancePolicy.objects.create(
        project=project, version=last + 1, config=config, checksum=digest(config), policy_kind="b4", is_active=True,
    )


def publish_live_baseline(project, run, config, prepared):
    from apps.ctconfig import bindings, revisions
    from apps.ctconfig.baseline import invalidate_champion
    from apps.ctconfig.snapshots import get_snapshot

    parent = project.config_revisions.get(public_id=config["revision_id"], state="published")
    document = {
        **parent.document,
        "bindings": {**parent.document["bindings"], "champion_version_id": str(run.candidate.public_id)},
    }
    revision = revisions.draft(project, document, parent=parent)
    revision.provenance = parent.provenance
    revision.save(update_fields=["provenance"])
    revisions.publish(revision)
    config.update(revision_id=str(revision.public_id), pilot_lock_sha256=revision.checksum)
    snapshot = get_snapshot(project, config["dataset_id"])
    checksums = dict(run.candidate.artifacts.filter(kind__in=bindings.KINDS).values_list("kind", "checksum"))
    inputs = {
        "deployment_pk": run.deployment_id, "dataset_sha256": snapshot.digest,
        "revision_sha256": revision.checksum, "features": snapshot.features,
        "split_digests": snapshot.purposes_digests, "split_counts": snapshot.split_counts,
        "artifact_checksums": checksums, "class_mapping": config["class_mapping"],
        "threshold": prepared["threshold"], "calibration_version": prepared["calibration_version"],
    }
    result = {
        **inputs, **prepared, "sha256": config["baseline_sha256"],
        **{role: {**prepared[role], "pk": config[f"{role}_pk"], "id": config[f"{role}_id"]}
           for role in ("reference", "calibration")},
        "calibration_source": {
            "kind": "version_artifact", "version_id": str(run.candidate.public_id),
            "sha256": checksums["calibration"],
        },
    }
    config["pilot_model"] = {
        **config["pilot_model"], "champion": {
            **config["pilot_model"]["champion"],
            "input_schema_sha256": checksums["input_schema"],
            "feature_schema_sha256": checksums["input_schema"],
            "calibration_sha256": checksums["calibration"],
            "label_mapping_sha256": checksums["label_mapping"],
            "calibration_version": prepared["calibration_version"],
            "decision_threshold": prepared["threshold"],
        },
    }
    baseline = project.baseline_runs.create(
        revision=revision, version=run.candidate, dataset_id=snapshot.snapshot_id,
        inputs=inputs, result=result, state="ready",
    )
    config["baseline_id"] = str(baseline.public_id)
    bindings.protect_snapshot(project, snapshot.snapshot_id, "live_policy", revision.public_id)
    invalidate_champion(project)


@transaction.atomic
def apply_observation(event, observed, healthy, previous_ok):
    project = project_lock(observed.project_id)
    run = MaintenanceRun.objects.select_for_update().get(pk=observed.pk)
    if not project.is_active or project.deletion_state != "active" or not event_is_current(event):
        return True
    if run.state != "verifying_cutover":
        return True
    if project.active_deployment_id != run.deployment_id:
        return finish(run, "superseded", "active_deployment_changed")
    now = timezone.now()
    limits = run.decision.policy.config["operations"]
    previous_probe = run.last_probe_at
    step, _ = run.step_attempts.get_or_create(
        step="verify_runtime", attempt_number=1,
        defaults={"backend": "control-plane", "idempotency_key": f"{run.public_id}/verify_runtime/1", "status": "running"},
    )
    run.last_probe_at = now
    if live_self_service(run) and (not run.decision.policy.is_active or not revision_current(project, run)):
        healthy = False
    if not healthy:
        if step.started_at:
            step.started_at = None
            step.save(update_fields=["started_at"])
        run.unhealthy_since = run.unhealthy_since or now
        run.save(update_fields=["unhealthy_since", "last_probe_at", "updated_at"])
        if now < run.unhealthy_since + timedelta(seconds=limits["recovery_timeout_seconds"]):
            return False
        step.status = "failed"
        step.completed_at = now
        step.save(update_fields=["status", "completed_at"])
        if not previous_ok or run.previous_deployment.status != "succeeded":
            if live_self_service(run):
                from apps.ctconfig.execution import deactivate_live

                deactivate_live(project, reason="rollback_target_unavailable")
            elif manual(run):
                _sync_ct_champion(project)
            return finish(run, "failed", "rollback_target_unavailable")
        point(project, run.previous_deployment, invalidate_baselines=False)
        claim_deployment_stop(project, run.deployment)
        enqueue(project.pk, "invalidate-rollback", run.public_id)
        return finish(run, "rolled_back", "candidate_health_timeout")
    run.unhealthy_since = None
    run.save(update_fields=["unhealthy_since", "last_probe_at", "updated_at"])
    if step.started_at is None or not previous_probe or now - previous_probe > MAX_PROBE_GAP:
        step.started_at = now
        step.save(update_fields=["started_at"])
    if now < step.started_at + timedelta(seconds=limits["previous_deployment_retention_seconds"]):
        return False
    if not run.recipe.get("session_id"):
        if not run.decision.policy.is_active:
            return finish(run, "superseded", "active_policy_changed")
        activate_baseline(project, run)
    _sync_ct_champion(project, invalidate_baselines=False)
    if run.recipe.get("session_id"):
        from apps.ctconfig.baseline import invalidate_champion

        invalidate_champion(project)
    from apps.drift.models import DriftMonitor

    DriftMonitor.objects.filter(version__project=project).exclude(version_id=run.candidate_id).update(is_active=False)
    if run.previous_deployment_id:
        old = Deployment.objects.select_for_update().select_related("version").get(pk=run.previous_deployment_id)
        claim_deployment_stop(project, old)
    step.status = "succeeded"
    step.completed_at = now
    step.save(update_fields=["status", "completed_at"])
    return finish(run, "applied")

"""Bind a Replay session to its own immutable execution policy and label ledger."""

from datetime import timedelta
from math import ceil
from uuid import UUID

from django.db import transaction
from django.db.models import Max
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import NotFound

from apps.ct import recipes
from apps.ct.bootstrap import timestamp
from apps.ct.labeling import project_lock
from apps.ct.models import LabelBudget, MaintenancePolicy
from apps.experiments.models import REPLAY_TERMINAL
from common.contracts import validator
from common.display_names import effective_display_name
from ct_statistics import POOLS

from . import baseline, bindings, snapshots
from .revisions import RevisionError


@transaction.atomic
def materialize(project, revision_id, session_id, scenario, *, pool_capacity):
    """Call inside session creation's receipt and transaction, using its assigned session UUID."""
    from .access import capabilities

    project = project_lock(project.pk)
    if not capabilities(project)["replay"]:
        raise NotFound()
    row = get_object_or_404(project.config_revisions, public_id=revision_id, state__in=("published", "superseded"))
    now = timezone.now()
    try:
        valid = validator.validate(scenario, kind="replay.scenario", now=now).valid
        if valid and scenario["limits"]["deadline_at"]:
            timestamp(scenario["limits"]["deadline_at"])
    except (ValueError, OverflowError):
        valid = False
    if not valid:
        raise RevisionError("validation_failed", "Check the Replay scenario.", 400)
    doc = row.document
    pins = doc["bindings"]
    revision_pins = {"policy_revision_id": str(row.public_id), "dataset_id": pins["dataset_id"],
                     "champion_version_id": pins["champion_version_id"]}
    if doc["mode"] != "replay" or scenario["bindings"] != revision_pins:
        raise RevisionError("feature_blocked", "Replay must match the published revision's Version and dataset snapshot.")
    if scenario["scoring"]["source"] != "live_version":
        raise RevisionError("feature_blocked", "Self-service Replay requires pinned Version scoring.")
    episode = f"replay-{UUID(str(session_id))}"
    scenario_sha = validator.checksum(scenario)
    existing = project.maintenance_policies.filter(config__episode=episode).first()
    if existing:
        if existing.config.get("scenario_sha256") != scenario_sha:
            raise RevisionError("idempotency_conflict", "The session already has different execution pins.")
        return existing, project.label_budgets.get(episode_key=episode)
    if project.replay_sessions.exclude(state__in=REPLAY_TERMINAL).exists():
        raise RevisionError("feature_blocked", "Finish the active Replay before activating a new one.")
    job = row.baselines.select_related("revision").filter(state="ready", version__public_id=pins["champion_version_id"]).first()
    if not job or baseline.invalid(job, project):
        raise RevisionError("feature_blocked", "baseline_computed is required for the active Champion.")

    snapshot = snapshots.get_snapshot(project, job.dataset_id)
    mode = scenario["execution_mode"]
    recipe = None
    if mode == "candidate_only":
        available = recipes.available(project, doc, snapshot)
        if not {"recipe_published", "compute_budget", "dataset_train", "dataset_gate_holdout"} <= available:
            raise RevisionError("feature_blocked", "Candidate execution requires a frozen recipe, dataset splits and compute budget.", 422)
        recipe = recipes.bound(project, doc)
    count = snapshot.split_counts.get("replay", 0)
    size = doc["window"]["size_rows"]
    limits = scenario["limits"]
    rows = min(count, limits["max_rows"], limits["max_predictions"], limits["max_windows"] * size)
    if rows < 1:
        raise RevisionError("feature_blocked", "dataset_replay is required to activate Replay.")
    label_budget = doc["label_budget"]
    quota = label_budget["quota"]
    if quota["mode"] == "auto":
        quota = validator.nominal_quota(doc, ceil(rows / size))
    quota = {pool: min(quota[pool], pool_capacity[pool]) for pool in POOLS}
    if scenario["label_clock"]["mode"] == "never":
        quota = dict.fromkeys(POOLS, 0)
    elif not 0 < sum(quota.values()) <= 2147483647:
        raise RevisionError("quota_exceeded", "Replay needs a positive label quota within the ledger limit.")

    bounds = [doc["run_limits"], limits]
    deadlines = [now + timedelta(seconds=bound["max_wall_seconds"]) for bound in bounds]
    deadlines.extend(timestamp(bound["deadline_at"]) for bound in bounds if bound["deadline_at"])
    deadline = min(deadlines)
    if deadline <= now:
        raise RevisionError("feature_blocked", "The run deadline has passed.")
    bindings.protect_snapshot(project, job.dataset_id, "session", session_id)

    result = job.result
    pilot_model = {
        "window_size": size, "audit_k": doc["audit"]["every_n_windows"],
        "m1": doc["audit"]["first_round_rows"], "m2": doc["audit"]["second_round_rows"],
        **doc["thresholds"],
        "retrain": {"rows": doc["retrain"]["min_rows"], "positives": doc["retrain"]["min_positives"]},
        "gate": {"rows": doc["gate"]["min_rows"], "positives": doc["gate"]["min_positives"],
                 "metric": doc["gate"]["metric"]},
        "champion": {"feature_schema_sha256": result["artifact_checksums"]["input_schema"],
                     "input_schema_sha256": result["artifact_checksums"]["input_schema"],
                     "calibration_sha256": result["artifact_checksums"]["calibration"],
                     "label_mapping_sha256": result["artifact_checksums"]["label_mapping"],
                     "calibration_version": result["calibration_version"], "decision_threshold": result["threshold"]},
    }
    config = {
        "mode": "replay", "model": job.version.version, "episode": episode, "execution_mode": mode,
        "origin": "self_service", "provenance": row.provenance, "revision_id": str(row.public_id),
        "pilot_lock_sha256": row.checksum, "pilot_model": pilot_model, "scenario_sha256": scenario_sha,
        "dataset_id": str(job.dataset_id), "dataset_sha256": result["dataset_sha256"], "baseline_id": str(job.public_id),
        "window_seconds": scenario["pace"]["window_wall_seconds"], "grace_seconds": 0,
        "drift_min_samples": 100, "champion_pk": job.version_id, "baseline_sha256": result["sha256"],
        "pool_percent": label_budget["pool_percent"], "compute_budget": doc["compute_budget"], "quota": quota,
        "seed": doc["seed"], "scenario_seed": scenario["seed"], "deadline": deadline.isoformat(), "max_rows": rows,
        **{key: result[key] for key in ("threshold", "class_mapping", "calibration_version", "features", "reference_errors", "atc_threshold")},
        **{f"{role}_{key}": result[role][key] for role in baseline.SPLITS for key in ("pk", "id")},
    }
    if recipe is not None:
        config.update(
            automation_recipe={"id": str(recipe.public_id), "sha256": recipe.checksum,
                               "document": recipe.document, "files": recipe.files},
            gate_limits={key: value for key, value in doc["gate"].items()
                         if key.startswith(("minimum_", "historical_"))},
            operations={"recovery_timeout_seconds": 120, "previous_deployment_retention_seconds": 120},
            cutover_mode=doc["cutover"]["mode"],
        )
    last = project.maintenance_policies.aggregate(value=Max("version"))["value"] or 0
    policy = MaintenancePolicy.objects.create(
        project=project, version=last + 1, policy_kind="b4", config=config, checksum=validator.checksum(config),
    )
    budget = LabelBudget.objects.create(
        project=project, episode_key=episode, seed=doc["seed"], deadline_at=deadline, total_quota=sum(quota.values()),
        **{f"{purpose}_quota": value for purpose, value in quota.items()},
    )
    return policy, budget


def live_status(project):
    active = (
        project.maintenance_policies.filter(is_active=True, config__origin="self_service", config__mode="live")
        .order_by("-version")
        .first()
    )
    if active:
        config = active.config
        rev_id = config.get("revision_id")
        rev = project.config_revisions.filter(public_id=rev_id).first() if rev_id else None
        job = rev.baselines.filter(version_id=config.get("champion_pk")).order_by("-pk").first() if rev else None
        stale = bool(not job or baseline.invalid(job, project))
        return {
            "active": True,
            "public_endpoint": project.access_mode == "public",
            "revision_id": rev_id,
            "revision_display_name": (
                effective_display_name(rev.display_name, rev.public_id, "config") if rev else None
            ),
            "episode_key": config.get("episode"),
            "cutover_mode": config.get("cutover_mode", "manual_approval"),
            "policy_version": active.version,
            "baseline_stale": stale,
            "deactivated_reason": None,
            "activated_at": active.created_at.isoformat(),
        }
    last = (
        project.maintenance_policies.filter(is_active=False, config__origin="self_service", config__mode="live")
        .order_by("-version")
        .first()
    )
    last_rev_id = last.config.get("revision_id") if last else None
    last_rev = project.config_revisions.filter(public_id=last_rev_id).first() if last_rev_id else None
    return {
        "active": False,
        "public_endpoint": project.access_mode == "public",
        "revision_id": last_rev_id,
        "revision_display_name": (
            effective_display_name(last_rev.display_name, last_rev.public_id, "config") if last_rev else None
        ),
        "episode_key": last.config.get("episode") if last else None,
        "cutover_mode": last.config.get("cutover_mode") if last else None,
        "policy_version": last.version if last else None,
        "baseline_stale": False,
        "deactivated_reason": last.config.get("deactivated_reason") if last else None,
        "activated_at": None,
    }


@transaction.atomic
def activate_live(project, revision_id, actor):
    from apps.ct.evidence import sync_champion
    from apps.registry.models import RegistryAlias

    from .access import capabilities

    project = project_lock(project.pk)
    if not capabilities(project)["live_ct"]:
        raise NotFound()
    row = get_object_or_404(project.config_revisions, public_id=revision_id, state="published")
    doc = row.document
    if doc["mode"] != "live":
        raise RevisionError("feature_blocked", "Only published live-mode revisions can activate Live CT.", 422)
    if project.replay_sessions.exclude(state__in=REPLAY_TERMINAL).exists():
        raise RevisionError("feature_blocked", "Finish the active Replay before activating Live CT.", 422)
    cutover_mode = doc["cutover"]["mode"]
    if cutover_mode == "automatic" and not actor.has_perm("ct.auto_cutover"):
        raise RevisionError("feature_blocked", "Automatic cutover requires the ct.auto_cutover permission.", 403)
    pins = doc["bindings"]
    job = row.baselines.select_related("revision", "version").filter(
        state="ready", version__public_id=pins["champion_version_id"],
    ).first()
    if not job or baseline.invalid(job, project):
        raise RevisionError("feature_blocked", "A ready baseline matching the active Champion is required.", 422)
    snapshot = snapshots.get_snapshot(project, job.dataset_id)
    recipe = None
    if pins.get("recipe_id"):
        available = recipes.available(project, doc, snapshot)
        if not {"recipe_published", "compute_budget", "dataset_train", "dataset_gate_holdout"} <= available:
            raise RevisionError("feature_blocked", "Live retraining requires a frozen recipe, dataset splits and compute budget.", 422)
        recipe = recipes.bound(project, doc)
        from apps.experiments import entitlements

        if not recipe or not entitlements.permits_candidates(
            entitlements.for_account(project.owner), recipes.required_seconds(recipe.document)
        ):
            raise RevisionError("feature_blocked", "Candidate execution exceeds the account plan.", 422)
    now = timezone.now()
    run_limits = doc["run_limits"]
    deadline = now + timedelta(seconds=run_limits["max_wall_seconds"])
    if run_limits.get("deadline_at"):
        deadline = min(deadline, timestamp(run_limits["deadline_at"]))
    if deadline <= now:
        raise RevisionError("feature_blocked", "The run deadline has passed.", 422)

    label_budget = doc["label_budget"]
    quota = label_budget["quota"]
    if quota["mode"] == "auto":
        quota = validator.nominal_quota(doc, max(1, ceil(run_limits["max_wall_seconds"] / max(1, doc["window"]["duration_seconds"]))))
    quota = {pool: int(quota[pool]) for pool in POOLS}
    if not 0 < sum(quota.values()) <= 2147483647:
        raise RevisionError("quota_exceeded", "Live CT needs a positive label quota within the ledger limit.", 422)

    last = project.maintenance_policies.aggregate(value=Max("version"))["value"] or 0
    next_version = last + 1
    episode = f"live-{row.public_id}-{next_version}"
    bindings.protect_snapshot(project, job.dataset_id, "live_policy", row.public_id)

    project.maintenance_policies.filter(is_active=True).update(is_active=False)
    project.label_budgets.filter(status="open", episode_key__startswith="live-").update(status="closed")

    result = job.result
    size = doc["window"]["size_rows"]
    pilot_model = {
        "window_size": size, "audit_k": doc["audit"]["every_n_windows"],
        "m1": doc["audit"]["first_round_rows"], "m2": doc["audit"]["second_round_rows"],
        **doc["thresholds"],
        "retrain": {"rows": doc["retrain"]["min_rows"], "positives": doc["retrain"]["min_positives"]},
        "gate": {"rows": doc["gate"]["min_rows"], "positives": doc["gate"]["min_positives"], "metric": doc["gate"]["metric"]},
        "champion": {"feature_schema_sha256": result["artifact_checksums"]["input_schema"],
                     "input_schema_sha256": result["artifact_checksums"]["input_schema"],
                     "calibration_sha256": result["artifact_checksums"]["calibration"],
                     "label_mapping_sha256": result["artifact_checksums"]["label_mapping"],
                     "calibration_version": result["calibration_version"], "decision_threshold": result["threshold"]},
    }
    config = {
        "mode": "live", "model": job.version.version, "episode": episode,
        "execution_mode": "live_automation" if recipe is not None else "observe_only",
        "origin": "self_service", "provenance": row.provenance, "revision_id": str(row.public_id),
        "pilot_lock_sha256": row.checksum, "pilot_model": pilot_model,
        "dataset_id": str(job.dataset_id), "dataset_sha256": result["dataset_sha256"], "baseline_id": str(job.public_id),
        "window_seconds": doc["window"]["duration_seconds"], "grace_seconds": 60,
        "drift_min_samples": 100, "champion_pk": job.version_id, "baseline_sha256": result["sha256"],
        "pool_percent": label_budget["pool_percent"], "compute_budget": doc["compute_budget"], "quota": quota,
        "seed": doc["seed"], "deadline": deadline.isoformat(),
        "cutover_mode": cutover_mode,
        **{key: result[key] for key in ("threshold", "class_mapping", "calibration_version", "features", "reference_errors", "atc_threshold")},
        **{f"{role}_{key}": result[role][key] for role in baseline.SPLITS for key in ("pk", "id")},
    }
    if recipe is not None:
        config.update(
            automation_recipe={"id": str(recipe.public_id), "sha256": recipe.checksum,
                               "document": recipe.document, "files": recipe.files},
            gate_limits={key: value for key, value in doc["gate"].items()
                         if key.startswith(("minimum_", "historical_"))},
            operations={"recovery_timeout_seconds": 120, "previous_deployment_retention_seconds": 120},
        )
    MaintenancePolicy.objects.create(
        project=project, version=next_version, policy_kind="b4", config=config,
        checksum=validator.checksum(config), is_active=True,
    )
    LabelBudget.objects.create(
        project=project, episode_key=episode, seed=doc["seed"], deadline_at=deadline, total_quota=sum(quota.values()),
        **{f"{purpose}_quota": value for purpose, value in quota.items()},
    )
    if project.active_deployment_id:
        RegistryAlias.objects.update_or_create(
            project=project, name="champion",
            defaults={"version_id": project.active_deployment.version_id},
        )
    sync_champion(project)
    return live_status(project)


@transaction.atomic
def deactivate_live(project, reason="owner_paused"):
    from apps.ct.evidence import sync_champion

    project = project_lock(project.pk)
    for pol in project.maintenance_policies.filter(is_active=True, config__origin="self_service", config__mode="live"):
        pol.is_active = False
        pol.config = {**pol.config, "deactivated_reason": reason}
        pol.save(update_fields=["is_active", "config", "updated_at"])
    project.label_budgets.filter(status="open", episode_key__startswith="live-").update(status="closed")
    sync_champion(project)
    return live_status(project)

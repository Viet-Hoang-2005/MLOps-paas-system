"""Build and persist a server-owned manifest from an immutable Replay input."""

import math
import re
from dataclasses import asdict
from datetime import timedelta
from uuid import UUID

from botocore.exceptions import BotoCoreError, ClientError
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import NotFound

from apps.ct import recipes
from apps.ct.bootstrap import active_champion, timestamp
from apps.ct.labeling import project_lock
from apps.ctconfig import baseline, snapshots
from apps.ctconfig.revisions import RevisionError
from common.contracts import conditions, validator
from common.display_names import coerce_initial_display_name
from ct_statistics import POOLS, pool_and_rank

from . import entitlements
from .models import ReplayScenario


def replay_plan(project):
    from apps.ctconfig.access import capabilities

    plan = entitlements.for_account(project.owner)
    return plan if plan and capabilities(project, plan)["replay"] else None


def allowed(project):
    return replay_plan(project) is not None


def revision_for(project, pins):
    revision = get_object_or_404(project.config_revisions, public_id=pins["policy_revision_id"],
                                state__in=("published", "superseded"))
    doc = revision.document
    if doc["mode"] != "replay" or any(pins[key] != doc["bindings"][key]
                                     for key in ("dataset_id", "champion_version_id")):
        raise RevisionError("feature_blocked", "Choose the Version and dataset bound to the published revision.")
    return revision


def event_at(document, offset):
    clock = document["event_clock"]
    return timestamp(clock["start_at"]) + timedelta(seconds=offset * clock["seconds_per_sample"])


def live_pins(project, revision, snapshot, champion):
    return {
        "project_id": str(project.public_id), "revision_checksum": revision.checksum,
        "dataset_digest": snapshot.digest, "version_id": str(champion.public_id),
        "image_digest": project.active_deployment.build.image_digest,
        "deployment_id": str(project.active_deployment.public_id),
    }


def preview(project, document):
    plan = replay_plan(project)
    if plan is None:
        raise NotFound()
    response = dict(valid=False, errors=[], blocked=[], event_range=None, windows=None,
                    predictions=None, label_quota=None, estimate=None, checksum=None)
    now = timezone.now()
    try:
        validation = validator.validate(document, kind="replay.scenario", now=now)
    except (ValueError, OverflowError):
        return _invalid(response, "/event_clock", "Use a valid simulated event period.")
    if not validation.valid:
        response["errors"] = [asdict(issue) for issue in validation.errors[:100]]
        return response, None
    try:
        deadline = document["limits"]["deadline_at"]
        if deadline:
            timestamp(deadline)
    except ValueError:
        return _invalid(response, "/limits/deadline_at", "Use a valid run deadline.")

    pins = document["bindings"]
    mode = document["execution_mode"]
    available = {"run_limits"}
    response["valid"] = True
    if not all(pins.values()):
        response["blocked"] = _blocked(available, mode)
        return response, None
    # UUIDs may be entered with uppercase digits. Persist the canonical identity.
    pins = {key: str(UUID(value)) for key, value in pins.items()}
    document = {**document, "bindings": pins}
    revision = revision_for(project, pins)
    version = get_object_or_404(project.versions, public_id=pins["champion_version_id"], deletion_requested=False)
    source = snapshots.get_snapshot(project, pins["dataset_id"])
    champion = active_champion(project)
    available.add("policy_published")
    if champion and champion.pk == version.pk and re.fullmatch(
        r"sha256:[a-f0-9]{64}", project.active_deployment.build.image_digest
    ):
        available.add("champion_serving")
    job = revision.baselines.filter(state="ready", version=version, dataset_id=source.snapshot_id).first()
    if job and not baseline.invalid(job, project):
        available.update(("baseline_computed", "input_schema_match", "class_mapping_match",
                          "champion_probability", "threshold", "dataset_reference", "dataset_calibration"))
    if source.split_counts.get("replay"):
        available.add("dataset_replay")
    if source._dataset.labels_key and source._dataset.labels_sha256:
        available.add("dataset_labels")

    policy = revision.document
    compute_seconds = 0
    if mode == "candidate_only":
        available.update(recipes.available(project, policy, source))
        if "recipe_published" in available:
            compute_seconds = recipes.required_seconds(recipes.bound(project, policy).document)
    size = policy["window"]["size_rows"]
    limits = document["limits"]
    total = min(source.split_counts.get("replay", 0), limits["max_rows"], limits["max_predictions"],
                limits["max_windows"] * size)
    count = math.ceil(total / size)
    reason = entitlements.limit_reason(
        plan, windows=count, predictions=total,
        candidate_seconds=max(1, compute_seconds) if mode == "candidate_only" else None,
    )
    if reason:
        return _invalid(response, "/limits", reason)
    if document["scoring"]["source"] != "live_version":
        return _invalid(response, "/scoring/source", "Select pinned Version scoring for an uploaded dataset.")
    if any(bound["deadline_at"] and timestamp(bound["deadline_at"]) <= now
           for bound in (limits, policy["run_limits"])):
        return _invalid(response, "/limits/deadline_at", "Use a future run deadline.")
    if (document["label_clock"]["mode"] == "dataset_column"
        and source._dataset.document["columns"]["label_time"]["mode"] == "none"):
        return _invalid(response, "/label_clock/mode", "The dataset needs a label arrival column.")

    capacity = dict.fromkeys(POOLS, 0)
    end_clocks = []
    if total:
        try:
            capacity, end_clocks = _pool_capacity(source, policy, total, size)
        except ValueError:
            return _invalid(response, "/bindings/dataset_id", "Replay needs intact, ordered samples with IDs of at most 128 characters.")
        except (BotoCoreError, ClientError, OSError) as exc:
            raise RevisionError("feature_blocked", "Replay dataset storage is unavailable.", 503) from exc
    quota = policy["label_budget"]["quota"]
    if quota["mode"] == "auto":
        quota = validator.nominal_quota(policy, count)
    quotas = {pool: min(quota[pool], capacity[pool]) for pool in POOLS}
    if document["label_clock"]["mode"] == "never":
        quotas = dict.fromkeys(POOLS, 0)
        available.update(("dataset_labels", "label_budget"))
    elif 0 < sum(quotas.values()) <= 2147483647:
        available.add("label_budget")
    start, end = event_at(document, 0), event_at(document, total)
    response.update(
        blocked=_blocked(available, mode),
        event_range={"start_at": start.isoformat().replace("+00:00", "Z"),
                     "end_at": end.isoformat().replace("+00:00", "Z")} if total else None,
        windows={"count": count, "full": total // size, "partial_rows": total % size},
        predictions=total, label_quota=quotas,
        estimate={"wall_seconds": count * document["pace"]["window_wall_seconds"], "vcpu_seconds": compute_seconds},
    )
    if response["blocked"]:
        return response, None
    manifest = {
        "document": document, "pins": live_pins(project, revision, source, champion),
        "total": total, "window_size": size, "total_windows": count, "pool_capacity": capacity,
        "window_end_clocks": end_clocks, "label_quota": quotas,
    }
    response["checksum"] = validator.checksum(manifest)
    return response, manifest


def _invalid(response, path, message):
    response.update(valid=False, errors=[{"code": "invalid_value", "path": path, "message": message}])
    return response, None


def _blocked(available, mode):
    return [{"feature": feature, "missing": missing}
            for feature, missing in conditions.blocked(available, conditions.REQUESTED[mode]).items()]


def _pool_capacity(source, policy, total, size):
    capacity = dict.fromkeys(POOLS, 0)
    ends = []
    previous = None
    read = 0
    for index, row in enumerate(snapshots.iter_rows(source, "replay", with_clock=True)):
        if index >= total:
            continue
        read += 1
        key = row["sample_id"]
        clock = row["event_time"]
        event = int(clock) if clock.isdecimal() else timestamp(clock)
        if not 0 < len(key) <= 128 or (previous is not None and previous > event):
            raise ValueError("Invalid Replay sample order.")
        pool, _ = pool_and_rank(policy["seed"], key, policy["label_budget"]["pool_percent"])
        capacity[pool] += 1
        if (index + 1) % size == 0 or index + 1 == total:
            ends.append(event if isinstance(event, int) else event.isoformat())
        previous = event
    if read != total:
        raise ValueError("Replay row count changed.")
    return capacity, ends


def checked_inputs(project, manifest):
    plan = replay_plan(project)
    if plan is None:
        raise NotFound()
    document, pins = manifest["document"], manifest["pins"]
    revision = revision_for(project, document["bindings"])
    candidate_seconds = None
    if document["execution_mode"] == "candidate_only":
        recipe = recipes.bound(project, revision.document)
        if recipe is None:
            raise RevisionError("feature_blocked", "The pinned Candidate recipe is unavailable.")
        candidate_seconds = recipes.required_seconds(recipe.document)
    reason = entitlements.limit_reason(
        plan, windows=manifest["total_windows"], predictions=manifest["total"], candidate_seconds=candidate_seconds,
    )
    if reason:
        raise RevisionError("feature_blocked", reason)
    source = snapshots.get_snapshot(project, document["bindings"]["dataset_id"])
    champion = active_champion(project)
    if not champion or str(champion.public_id) != pins["version_id"]:
        raise RevisionError("feature_blocked", "The pinned Version is unavailable.")
    if live_pins(project, revision, source, champion) != pins:
        raise RevisionError("version_conflict", "The pinned Replay inputs changed.")
    return revision, source, champion


@transaction.atomic
def save(project, manifest, checksum):
    project = project_lock(project.pk)
    checked_inputs(project, manifest)
    doc = manifest.get("document") if isinstance(manifest, dict) else {}
    initial_name = coerce_initial_display_name(doc.get("title") if isinstance(doc, dict) else "")
    scenario, _ = ReplayScenario.objects.get_or_create(
        project=project,
        checksum=checksum,
        defaults={"manifest": manifest, "display_name": initial_name},
    )
    return scenario

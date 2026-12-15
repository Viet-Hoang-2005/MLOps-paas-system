"""Operator provisioning for checksum-pinned CT policies and replay windows."""

import csv
import hashlib
import io
import json
from datetime import UTC
from pathlib import Path
from uuid import UUID

from django.conf import settings
from django.core.management.base import CommandError
from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from apps.catalog.models import ModelProject
from apps.ct.datasets import provision_recipe
from apps.ct.evidence import MAX_ROWS, create_window
from apps.ct.models import DatasetSnapshot, LabelBudget, MaintenancePolicy
from apps.production.models import PredictionRecord
from ct_statistics import POOLS, canonical_json, fit_atc
from infrastructure.storage import S3Storage
from infrastructure.storage.paths import project_prefix


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def timestamp(value):
    result = parse_datetime(value) if isinstance(value, str) else None
    if not result or timezone.is_naive(result):
        raise ValueError("Provide an ISO 8601 timestamp with timezone.")
    return result.astimezone(UTC)


def verified_bundle(bundle_path, locked_model):
    path = Path(bundle_path)
    bundle = read_json(path)
    if bundle["snapshot_id"] != locked_model["snapshot_id"] or bundle["champion"] != locked_model["champion"]:
        raise ValueError("Baseline provenance does not match the locked snapshot and Champion.")
    contents = {}
    for role in ("reference", "calibration"):
        file = path.with_name(f"{role}.csv")
        if file.stat().st_size > 128 * 1024**2:
            raise ValueError("Baseline input exceeds 128 MiB.")
        contents[role] = file.read_bytes()
        if sha256(contents[role]) != bundle[f"{role}_sha256"]:
            raise ValueError(f"The {role} checksum does not match the baseline manifest.")
    mapping = bundle["class_mapping"]
    if set(mapping) != {"0", "1"} or any(not isinstance(x, str) or not x for x in mapping.values()):
        raise ValueError("Expected a binary class mapping.")
    if sha256(canonical_json(mapping)) != locked_model["champion"]["label_mapping_sha256"]:
        # Train artifacts can be pretty-printed. The export verifies their original file digest.
        original = path.with_name("label_mapping.json").read_bytes()
        if sha256(original) != locked_model["champion"]["label_mapping_sha256"] or json.loads(original) != mapping:
            raise ValueError("Class mapping differs from the locked Champion.")
    with io.TextIOWrapper(io.BytesIO(contents["calibration"]), encoding="utf-8", newline="") as stream:
        reader = csv.DictReader(stream)
        if reader.fieldnames != ["probability", "label"]:
            raise ValueError("Calibration CSV must contain probability and label.")
        calibration = [(float(row["probability"]), int(row["label"])) for row in reader]
    if {label for _, label in calibration} != {0, 1} or any(not 0 <= p <= 1 for p, _ in calibration):
        raise ValueError("Calibration needs finite probabilities and both binary classes.")
    with io.TextIOWrapper(io.BytesIO(contents["reference"]), encoding="utf-8", newline="") as stream:
        reader = csv.reader(stream)
        header = next(reader, [])
        if header != [*bundle["features"], "prediction"] or not bundle["features"] or len(header) != len(set(header)):
            raise ValueError("Reference must contain the ordered feature columns and Champion predictions.")
        reference_count = sum(1 for _ in reader)
    if not reference_count:
        raise ValueError("The reference is empty.")
    return bundle, contents, calibration, reference_count


class EpisodeConflict(ValueError):
    pass


def automation_available():
    return (
        settings.TRAINING_EXECUTION_WATCH_ENABLED
        and (settings.CT_GATE_BACKEND != "docker" or settings.LOCAL_DEPLOYMENT_WATCH_ENABLED)
        and (settings.CT_GATE_BACKEND != "argo" or bool(settings.ARGO_CT_GATE_WEBHOOK_URL))
    )


def active_champion(project):
    active = project.active_deployment
    champion = active.version if active and active.status == "succeeded" else None
    if champion and champion.project_id == project.pk and not champion.deletion_requested:
        return champion


def verified_pilot(options):
    lock = read_json(options["lock"])
    checksum = lock.pop("lock_sha256")
    if checksum != sha256(canonical_json(lock)):
        raise ValueError("Pilot lock checksum does not match.")
    model = lock["models"][options["model"]]
    return lock, checksum, model


def deactivate(current):
    if current is None:
        return
    now = timezone.now()
    for period in current.serving_periods.select_related("budget").filter(ends_at__isnull=True):
        period.ends_at = min(now, period.budget.deadline_at)
        period.next_scan_at = now
        period.save(update_fields=["ends_at", "next_scan_at"])
    current.is_active = False
    current.save(update_fields=["is_active", "updated_at"])


@transaction.atomic
def provision(options, *, storage=None):
    lock, checksum, model = verified_pilot(options)
    bundle, contents, calibration, reference_count = verified_bundle(options["baseline"], model)
    project = ModelProject.objects.select_for_update(of=("self",)).select_related("owner").get(
        public_id=options["project"], deletion_state="active", is_active=True,
    )
    champion = active_champion(project)
    if not champion:
        raise ValueError("The project must have an active Champion deployment.")
    champion_info = model["champion"]
    if not champion.artifacts.filter(kind="calibration", checksum=champion_info["calibration_sha256"]).exists():
        raise ValueError("The deployed Champion calibration artifact differs from the Pilot lock.")
    deadline = timestamp(options["deadline"])
    if deadline <= timezone.now():
        raise ValueError("Episode deadline must be in the future.")
    quotas = {pool: options[pool] for pool in POOLS}
    if any(value < 0 for value in quotas.values()) or not sum(quotas.values()) or sum(quotas.values()) > 2147483647:
        raise ValueError("Set a positive episode quota within PostgreSQL integer bounds.")
    if not 60 <= options["window_seconds"] <= 86400 or not 0 <= options["grace_seconds"] <= 3600:
        raise ValueError("Window duration must be 60–86400 seconds and grace period 0–3600 seconds.")
    config = {
        "mode": options["mode"], "model": options["model"], "episode": options["episode"],
        "window_seconds": options["window_seconds"], "grace_seconds": options["grace_seconds"],
        "pool_percent": lock["pool_percent"], "pilot_lock_sha256": checksum, "pilot_model": model,
        "champion_pk": champion.pk, "threshold": champion_info["decision_threshold"],
        "calibration_version": champion_info["calibration_version"], "class_mapping": bundle["class_mapping"],
        "features": bundle["features"],
        "drift_min_samples": 100, "atc_threshold": fit_atc(calibration, champion_info["decision_threshold"]),
        "baseline_sha256": sha256(canonical_json(bundle)), "seed": options["seed"],
        "deadline": deadline.isoformat(), "quota": quotas,
    }
    if "lock_id" in options and (
        checksum != options["lock_id"] or config["baseline_sha256"] != options["bundle_id"]
        or str(champion.public_id) != options["champion_id"]
    ):
        raise ValueError("Selected resources changed.")
    if options.get("automation_snapshot") or options.get("automation_recipe"):
        if not options.get("automation_snapshot") or not options.get("automation_recipe"):
            raise ValueError("Set both automation snapshot and recipe to enable B4.")
        if not automation_available():
            raise ValueError("B4 automation requires execution observation and an Argo Events URL when using Argo.")
        storage = storage or S3Storage()
        recipe_prefix = f"{project_prefix(project.owner.tenant_id, project.public_id)}/ct/recipes/{checksum}"
        config["automation_recipe"], config["reference_errors"] = provision_recipe(
            storage, recipe_prefix, options["automation_snapshot"], options["automation_recipe"],
            model, config, contents["reference"], recipe_id=options.get("recipe_id"),
        )
        config["gate_limits"] = lock["gate"]
        profile = options.get("training_cpu_profile") or ("large" if options["model"] == "baf-mlp" else "medium")
        if "training_resources" in options:
            config["training_resources"] = options["training_resources"]
            config["training_cpu_profile"] = profile
        elif settings.CT_GATE_BACKEND == "argo":
            from apps.training.resources.options import CPU_PROFILES, validate_resources

            cpu, memory = dict(zip(("small", "medium", "large"), CPU_PROFILES, strict=True))[profile]
            validate_resources(
                {"vcpu": cpu, "memory_mb": memory, "max_runtime_seconds": min(3600, settings.TRAINING_MAX_RUNTIME_SECONDS)},
                static_only=True,
            )
            config["training_resources"] = {"vcpu": cpu, "memory_mb": memory}
        config["operations"] = lock["operations"]
    current = project.maintenance_policies.filter(is_active=True).first()
    if current and current.checksum == sha256(canonical_json(config)):
        return current
    budget = project.label_budgets.filter(episode_key=options["episode"]).first()
    if budget:
        automation_keys = {
            "automation_recipe", "reference_errors", "gate_limits", "operations", "training_resources", "training_cpu_profile",
        }
        original = {key: value for key, value in config.items() if key not in automation_keys}
        if (
            not current or current.config.get("automation_recipe") or not config.get("automation_recipe")
            or current.checksum != sha256(canonical_json(original))
        ):
            raise EpisodeConflict("Episode already exists with a different configuration.")
    storage = storage or S3Storage()
    prefix = f"{project_prefix(project.owner.tenant_id, project.public_id)}/ct/baselines/{config['baseline_sha256']}"
    for role, count in (("reference", reference_count), ("calibration", len(calibration))):
        value = contents[role]
        obj = storage.put(f"{prefix}/{role}.csv", value, "text/csv")
        if storage.compute_sha256(obj.uri) != sha256(value):
            raise ValueError("Baseline object failed checksum verification.")
        snapshot = DatasetSnapshot.objects.create(
            project=project, role=role, manifest_uri=obj.uri, manifest_checksum=obj.checksum,
            schema_checksum=champion_info["feature_schema_sha256"], row_count=count, sealed_at=timezone.now(),
            metadata={"source_snapshot_id": model["snapshot_id"], "champion_id": str(champion.public_id)},
        )
        config[f"{role}_pk"] = snapshot.pk
        config[f"{role}_id"] = str(snapshot.public_id)
    deactivate(current)
    version = project.maintenance_policies.order_by("-version").values_list("version", flat=True).first() or 0
    checksum = sha256(canonical_json({k: v for k, v in config.items() if k not in {
        "reference_pk", "reference_id", "calibration_pk", "calibration_id",
    }}))
    policy = MaintenancePolicy.objects.create(
        project=project, version=version + 1, config=config, checksum=checksum, policy_kind="b4", is_active=True,
    )
    if budget is None:
        LabelBudget.objects.create(
            project=project, episode_key=options["episode"], seed=options["seed"], deadline_at=deadline,
            total_quota=sum(quotas.values()), **{f"{pool}_quota": value for pool, value in quotas.items()},
        )
    from apps.deployment.serving.rollout_tasks import _sync_ct_champion

    _sync_ct_champion(project)
    return policy


@transaction.atomic
def register_replay(project_id, payload):
    project = ModelProject.objects.select_for_update().get(public_id=project_id, is_active=True, deletion_state="active")
    policy = project.maintenance_policies.get(is_active=True)
    config = policy.config
    if config["mode"] != "replay":
        raise ValueError("The active policy is not configured for Replay.")
    budget = project.label_budgets.get(episode_key=config["episode"])
    start, end = timestamp(payload["starts_at"]), timestamp(payload["ends_at"])
    if start >= end or end > timezone.now():
        raise ValueError("Replay intervals must be non-empty and in the past.")
    keys = {str(UUID(key)): value for key, value in payload["samples"].items()}
    if (
        len(keys) != len(payload["samples"]) or not 0 < len(keys) <= min(MAX_ROWS, config["pilot_model"]["window_size"])
        or any(not isinstance(value, str) or not 0 < len(value) <= 255 for value in keys.values())
        or len(set(keys.values())) != len(keys)
    ):
        raise ValueError("Replay membership must be unique and fit in one Pilot window.")
    existing = project.evidence_windows.filter(policy=policy, starts_at__lt=end, ends_at__gt=start).first()
    if existing:
        if existing.starts_at == start and existing.ends_at == end and existing.replay_keys == keys:
            return existing
        raise ValueError("Replay window overlaps an existing interval.")
    records = PredictionRecord.objects.filter(
        project=project, model_version_id=config["champion_pk"], observed_at__gte=start, observed_at__lt=end,
        public_id__in=keys, evidence_window_sample__isnull=True,
    )
    if records.count() != len(keys):
        raise ValueError("Replay predictions are missing, already assigned or outside the Project, Champion or interval.")
    return create_window(policy, budget, config["champion_pk"], start, end, keys)


def command_error(exc):
    if isinstance(exc, (ValueError, TypeError, KeyError, OSError)):
        return CommandError(f"Invalid CT configuration: {exc}")
    return CommandError("The selected Project or active CT policy does not exist.")

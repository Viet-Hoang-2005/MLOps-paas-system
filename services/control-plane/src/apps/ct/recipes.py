"""Freeze, validate, and dry-run self-service training recipes from Workspace runs."""

import io
import json
import uuid
from zipfile import BadZipFile, ZipFile

from django.conf import settings
from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import NotFound, ValidationError

from apps.ct.datasets import prepare_dry_run_inputs, store
from apps.ct.models import TrainingRecipe
from apps.training.jobs.lifecycle import _submit_job_atomic
from apps.training.jobs.models import TrainingJob
from apps.training.workspace.models import TrainingWorkspace
from apps.training.jobs.storage_scope import validate_training_uri
from apps.training.resources.local_capacity import MAX_POOL_VCPU
from apps.training.resources.options import GPU_MODELS, runtime_options
from common.contracts import validator
from common.display_names import coerce_initial_display_name
from common.validation.transformer import validate_transformer_file
from infrastructure.storage import S3Storage
from infrastructure.storage.paths import project_prefix

PURPOSES = {"retrain": "initial_train", "validation": "validation", "calibration": "calibration", "reference": "reference"}
PROFILE_RESOURCES = {"small": (1, 2048), "medium": (2, 4096), "large": (4, 8192)}
MAX_MEDIUM_VCPU = MAX_POOL_VCPU // 2


def _cpu_profile_details():
    if settings.TRAINING_BACKEND == "docker":
        try:
            from apps.training.resources.local_capacity import capacity

            rows = capacity().get("cpu_profiles") or []
            if rows:
                return [
                    {"id": row["id"], "vcpu": row["vcpu"], "memory_mb": row["memory_mb"]}
                    for row in rows
                    if row.get("id") in PROFILE_RESOURCES
                ]
        except Exception:
            pass
    return [
        {"id": name, "vcpu": cpu, "memory_mb": memory}
        for name, (cpu, memory) in PROFILE_RESOURCES.items()
    ]


def _local_gpu_summary(gpu_enabled):
    if settings.TRAINING_BACKEND != "docker":
        return None
    if not (gpu_enabled and 1 in settings.TRAINING_GPU_COUNTS):
        return {"status": "disabled", "reason": "gpu_disabled", "devices": []}
    try:
        from apps.training.resources.local_gpu import inventory

        return inventory()
    except Exception:
        return {"status": "unavailable", "reason": "probe_unavailable", "devices": []}


def capabilities():
    runtimes = [value for value in runtime_options() if 60 <= value <= 3600]
    gpu_enabled = bool(settings.TRAINING_GPU_ENABLED)
    local_gpu = _local_gpu_summary(gpu_enabled)
    return {
        "backend": settings.TRAINING_BACKEND,
        "supported_flavors": ["sklearn", "pytorch"],
        "cpu_profiles": list(PROFILE_RESOURCES),
        "cpu_profile_details": _cpu_profile_details(),
        "gpu_enabled": gpu_enabled,
        "gpu_models": list(GPU_MODELS) if (gpu_enabled and settings.TRAINING_BACKEND == "argo") else [],
        **({"local_gpu": local_gpu} if local_gpu is not None else {}),
        "runtime_options": runtimes,
    }


def profile_vcpu(profile):
    if settings.TRAINING_BACKEND == "docker":
        return {"small": max(1, MAX_MEDIUM_VCPU // 2), "medium": MAX_MEDIUM_VCPU, "large": MAX_POOL_VCPU}[profile]
    return PROFILE_RESOURCES[profile][0]


def enabled(project):
    from apps.ctconfig.access import capabilities as project_capabilities

    return project_capabilities(project)["candidate"]


def bound(project, document):
    recipe_id = document["bindings"]["recipe_id"]
    if enabled(project) and recipe_id:
        return project.training_recipes.filter(public_id=recipe_id).first()
    return None


def required_seconds(document):
    profile = document["resources"].get("cpu_profile", "medium")
    return document["resources"]["max_runtime_seconds"] * profile_vcpu(profile)


def available(project, document, snapshot):
    recipe = bound(project, document)
    if recipe is None:
        return set()
    limits = document["compute_budget"]
    result = {"recipe_published"}
    if limits["max_training_jobs"] >= 1 and limits["max_vcpu_seconds"] >= required_seconds(recipe.document):
        result.add("compute_budget")
    if all(snapshot.split_counts.get(purpose) for purpose in PURPOSES.values()):
        result.add("dataset_train")
    if snapshot.split_counts.get("historical_holdout"):
        result.add("dataset_gate_holdout")
    return result


def freeze(project, document):
    files = workspace_files(project, document)
    storage = S3Storage()
    prefix = f"{project_prefix(project.owner.tenant_id, project.public_id)}/ct/recipes"
    refs = {name: store(storage, prefix, name, raw) for name, raw in files.items()}
    digest = validator.checksum({"document": document, "files": refs})
    initial_name = coerce_initial_display_name(document.get("title") if isinstance(document, dict) else "")
    return TrainingRecipe.objects.get_or_create(
        project=project,
        checksum=digest,
        defaults={"document": document, "files": refs, "display_name": initial_name},
    )[0]


def delete_recipe(project, recipe_id):
    from apps.ctconfig.revisions import RevisionError

    recipe = get_object_or_404(TrainingRecipe, project=project, public_id=recipe_id)
    recipe_key = str(recipe.public_id)
    in_published_revision = project.config_revisions.filter(
        state__in=("published", "superseded"),
        document__bindings__recipe_id=recipe_key,
    ).exists()
    in_run = project.maintenance_runs.filter(recipe__id=recipe_key).exists()
    if in_published_revision or in_run:
        raise RevisionError(
            "recipe_in_use",
            "This frozen recipe is referenced by a published B4 policy or CT run and cannot be deleted.",
            409,
        )
    for draft in project.config_revisions.filter(
        state__in=("draft", "validated"),
        document__bindings__recipe_id=recipe_key,
    ):
        doc = dict(draft.document)
        doc["bindings"] = {**doc.get("bindings", {}), "recipe_id": None}
        draft.document = doc
        draft.state = "draft"
        draft.version += 1
        draft.save(update_fields=["document", "state", "version", "updated_at"])
    recipe.delete()


def workspace_files(project, document):
    from apps.ctconfig.revisions import RevisionError

    workspace = document["workspace"]
    outputs = document["outputs"]
    resources = document["resources"]
    names = {workspace[key] for key in ("entrypoint", "config_file", "requirements_file", "feature_schema_file")}
    profile = resources["cpu_profile"]
    accel_type = resources.get("accelerator_type", "none")
    accel_model = resources.get("accelerator_model", "")
    if (
        document["flavor"] not in {"sklearn", "pytorch"}
        or profile not in PROFILE_RESOURCES
        or resources["max_runtime_seconds"] not in runtime_options()
        or {item["role"] for item in document["inputs"]} != PURPOSES.keys()
        or any(item["file_name"] in names for item in document["inputs"])
        or any(
            not name.endswith(".json")
            for role, name in outputs.items()
            if role not in {"model", "transformer"}
        )
    ):
        raise RevisionError("feature_blocked", "Recipe uses an unsupported flavor, resource profile, or output format.", 422)
    if accel_type == "gpu":
        if not settings.TRAINING_GPU_ENABLED:
            raise RevisionError("feature_blocked", "GPU training is not enabled on this environment.", 422)
        if settings.TRAINING_BACKEND == "argo" and accel_model not in GPU_MODELS:
            raise RevisionError("feature_blocked", "Select a supported GPU model (t4 or a10g).", 422)
    if "transformer" in outputs:
        try:
            validate_transformer_file(outputs["transformer"], 1)
        except ValidationError as exc:
            raise RevisionError("feature_blocked", "Declared transformer output uses an unsupported file extension.", 422) from exc
    if not workspace.get("snapshot_id"):
        raise RevisionError("feature_blocked", "Select a completed Workspace Training Job snapshot.", 422)
    job = get_object_or_404(
        TrainingJob, public_id=workspace["snapshot_id"], owner_id=project.owner_id, status="completed",
        workspace__owner_id=project.owner_id, model_flavor=document["flavor"], entry_point=workspace["entrypoint"],
    )
    if job.project_id not in (None, project.pk):
        raise NotFound()
    from apps.ct.pipeline import declared_outputs

    storage = S3Storage()
    try:
        declared_outputs(job, outputs)
        uri = validate_training_uri(job, storage.bucket, "code", job.code_snapshot_uri)
        with ZipFile(io.BytesIO(storage.read(uri, max_bytes=64 * 1024**2))) as archive:
            files = {}
            for name in sorted(names):
                matches = [entry for entry in archive.infolist() if entry.filename == name]
                if len(matches) != 1 or matches[0].file_size > 1024**2:
                    raise ValueError("Missing, duplicate, or oversized recipe file.")
                files[name] = archive.read(matches[0])
        if not isinstance(json.loads(files[workspace["config_file"]]), dict):
            raise ValueError("The recipe config must be an object.")
        schema = json.loads(files[workspace["feature_schema_file"]].decode())
        feature_order = schema.get("feature_order")
        if not isinstance(feature_order, list) or not feature_order or not all(isinstance(col, str) for col in feature_order):
            raise ValueError("The recipe feature schema must declare a non-empty feature_order list.")
        if files[workspace["requirements_file"]].decode() != job.requirements_text:
            raise ValueError("Snapshot dependencies differ from the completed Workspace run.")
    except (ValueError, KeyError, TypeError, BadZipFile) as exc:
        raise RevisionError("feature_blocked", str(exc) or "The completed run does not match the declared recipe.", 422) from exc

    return files


def validate_recipe(project, document, dataset_id=None):
    from dataclasses import asdict

    from apps.ctconfig import snapshots
    from apps.ctconfig.revisions import RevisionError

    if not isinstance(document, dict) or not document:
        return {
            "valid": False,
            "errors": [{"code": "validation_failed", "path": "", "message": "Provide a training recipe document."}],
            "warnings": [],
            "required_vcpu_seconds": None,
        }
    result = validator.validate(document, kind="training.recipe")
    if result.errors:
        return {
            "valid": False,
            "errors": [asdict(item) for item in result.errors[:100]],
            "warnings": [asdict(item) for item in result.warnings[:100]],
            "required_vcpu_seconds": None,
        }
    warnings = [asdict(item) for item in result.warnings[:100]]
    try:
        files = workspace_files(project, document)
    except RevisionError as exc:
        return {
            "valid": False,
            "errors": [{"code": exc.code, "path": "", "message": exc.message}],
            "warnings": warnings,
            "required_vcpu_seconds": required_seconds(document),
        }
    if dataset_id:
        snapshot = snapshots.get_snapshot(project, dataset_id)
        schema = json.loads(files[document["workspace"]["feature_schema_file"]].decode())
        if schema.get("feature_order") != snapshot.features:
            return {
                "valid": False,
                "errors": [{
                    "code": "feature_mismatch",
                    "path": "/workspace/feature_schema_file",
                    "message": "The recipe's feature_order differs from the selected dataset snapshot.",
                }],
                "warnings": warnings,
                "required_vcpu_seconds": required_seconds(document),
            }
    return {
        "valid": True,
        "errors": [],
        "warnings": warnings,
        "required_vcpu_seconds": required_seconds(document),
    }


def dry_run(project, document, dataset_id, actor):
    from apps.ctconfig import snapshots
    from apps.ctconfig.revisions import RevisionError
    from apps.training.resources.local_capacity import require_capacity

    if not isinstance(document, dict) or not document:
        raise RevisionError("validation_failed", "Provide a training recipe document.", 400)
    files = workspace_files(project, document)
    snapshot = snapshots.get_snapshot(project, dataset_id)
    if not all(snapshot.split_counts.get(purpose) for purpose in PURPOSES.values()):
        raise RevisionError("feature_blocked", "The selected dataset snapshot is missing required training splits.", 422)
    flavor = document["flavor"]
    entrypoint = document["workspace"]["entrypoint"]
    profile_id = document["resources"].get("cpu_profile", "medium")
    vcpu, memory_mb = PROFILE_RESOURCES[profile_id]
    accel_type = document["resources"].get("accelerator_type", "none")
    accel_model = document["resources"].get("accelerator_model", "") if (accel_type == "gpu" and settings.TRAINING_BACKEND == "argo") else ""
    short_runtime = min(document["resources"]["max_runtime_seconds"], min(runtime_options()))

    capacity = require_capacity(force=True) if settings.TRAINING_BACKEND == "docker" else None
    verified_gpu_id = ""
    if capacity is not None:
        matched = next((row for row in capacity["cpu_profiles"] if row["id"] == profile_id), capacity["cpu_profiles"][-1])
        vcpu, memory_mb = matched["vcpu"], matched["memory_mb"]
        if accel_type == "gpu":
            gpus = capacity.get("gpus") or []
            if not gpus:
                raise RevisionError("feature_blocked", "No local GPU device is available for dry-run.", 422)
            verified_gpu_id = gpus[0]["id"]

    run_key = uuid.uuid4()
    workspace, _ = TrainingWorkspace.objects.get_or_create(
        public_id=uuid.uuid5(project.public_id, f"ct-dry-run/{flavor}"),
        defaults={"owner": actor, "entry_point": entrypoint, "model_flavor": flavor},
    )
    job = TrainingJob.objects.create(
        project=project, owner=actor, workspace=workspace, backend=settings.TRAINING_BACKEND,
        storage_layout="tenant", entry_point=entrypoint, input_revision=workspace.revision,
        model_flavor=flavor, vcpu=vcpu, memory_mb=memory_mb,
        accelerator_type=accel_type, accelerator_count=1 if accel_type == "gpu" else 0,
        accelerator_model=accel_model, local_gpu_id=verified_gpu_id,
        max_runtime_seconds=min(short_runtime, settings.TRAINING_MAX_RUNTIME_SECONDS),
        run_key=run_key, submission_token=uuid.uuid4(),
    )
    storage = S3Storage()
    try:
        prepared = prepare_dry_run_inputs(document, files, snapshot, job, storage)
    except ValueError as exc:
        job.delete()
        raise RevisionError("feature_blocked", str(exc), 422) from exc
    with transaction.atomic():
        if job.backend == "argo":
            from apps.training.resources.quota import lock_owner

            lock_owner(actor.pk)
        current = TrainingJob.objects.select_for_update().get(pk=job.pk)
        current.code_snapshot_uri = prepared["code"]["uri"]
        current.output_uri = prepared["output_uri"]
        current.requirements_text = prepared["requirements"]
        current.save(update_fields=["code_snapshot_uri", "output_uri", "requirements_text", "updated_at"])
        _submit_job_atomic(current, verified_gpu_id=verified_gpu_id, local_capacity=capacity)
    return {"job_id": str(job.public_id), "workspace_id": str(workspace.public_id), "status": current.status}

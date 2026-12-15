"""Freeze the locally enabled HGB recipe from a completed Workspace run."""

import io
import json
from pathlib import Path
from zipfile import BadZipFile, ZipFile

from django.conf import settings
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import NotFound

from apps.ct.datasets import store
from apps.ct.models import TrainingRecipe
from apps.training.jobs.models import TrainingJob
from apps.training.jobs.storage_scope import validate_training_uri
from apps.training.resources.local_capacity import MAX_POOL_VCPU
from apps.training.resources.options import runtime_options
from common.contracts import validator
from infrastructure.storage import S3Storage
from infrastructure.storage.paths import project_prefix

PURPOSES = {"retrain": "initial_train", "validation": "validation", "calibration": "calibration", "reference": "reference"}
MAX_MEDIUM_VCPU = MAX_POOL_VCPU // 2
BUILTIN_FILES = Path(__file__).with_name("bank_marketing_hgb")


def builtin_document():
    path = validator.SCHEMA_DIR.parents[1] / "examples/v1/valid/recipe.bank-marketing-hgb.json"
    document = json.loads(path.read_bytes())
    document["workspace"]["snapshot_id"] = None
    return document


def enabled(project):
    from apps.ctconfig.baseline import scoring_allowed

    backends = {settings.TRAINING_BACKEND, settings.BUILD_BACKEND, settings.DEPLOYMENT_BACKEND, settings.CT_GATE_BACKEND}
    return (
        settings.CT_CANDIDATE_ENABLED and len(backends) == 1
        and (backends != {"argo"} or bool(settings.ARGO_CT_GATE_WEBHOOK_URL))
        and project.access_mode == "private"
        and scoring_allowed(project) and project.owner.has_perm("catalog.add_dataset")
    )


def bound(project, document):
    recipe_id = document["bindings"]["recipe_id"]
    if enabled(project) and recipe_id:
        return project.training_recipes.filter(public_id=recipe_id).first()
    return None


def required_seconds(document):
    return document["resources"]["max_runtime_seconds"] * MAX_MEDIUM_VCPU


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


def freeze(project, document=None):
    if document is None:
        document = builtin_document()
        files = {name: (BUILTIN_FILES / name).read_bytes() for name in (
            "train.py", "feature_schema.json", "config.json", "requirements.txt",
        )}
    else:
        files = workspace_files(project, document)
    storage = S3Storage()
    prefix = f"{project_prefix(project.owner.tenant_id, project.public_id)}/ct/recipes"
    refs = {name: store(storage, prefix, name, raw) for name, raw in files.items()}
    digest = validator.checksum({"document": document, "files": refs})
    return TrainingRecipe.objects.get_or_create(project=project, checksum=digest, defaults={"document": document, "files": refs})[0]


def workspace_files(project, document):
    from apps.ctconfig.revisions import RevisionError

    workspace = document["workspace"]
    outputs = document["outputs"]
    names = {workspace[key] for key in ("entrypoint", "config_file", "requirements_file", "feature_schema_file")}
    if (
        document["flavor"] != "sklearn" or document["algorithm"] != "hist_gradient_boosting"
        or document["calibration"]["score_source"] != "decision_function"
        or document["resources"]["cpu_profile"] != "medium"
        or document["resources"]["max_runtime_seconds"] not in runtime_options()
        or {item["role"] for item in document["inputs"]} != PURPOSES.keys()
        or any(item["file_name"] in names for item in document["inputs"])
        or "transformer" in outputs or any(not name.endswith(".json") for role, name in outputs.items() if role != "model")
    ):
        raise RevisionError("feature_blocked", "Use the sklearn Bank Marketing HGB recipe and medium CPU profile.", 422)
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
        if any(not isinstance(schema[field], list) for field in ("feature_order", "numeric_features", "categorical_features")):
            raise ValueError("Unsupported HGB feature schema.")
        if files[workspace["requirements_file"]].decode() != job.requirements_text:
            raise ValueError("Snapshot dependencies differ from the completed Workspace run.")
    except (ValueError, KeyError, TypeError, BadZipFile) as exc:
        raise RevisionError("feature_blocked", "The completed run does not match the declared recipe.", 422) from exc

    return files

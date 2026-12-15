import hashlib
import json
from dataclasses import asdict

from botocore.exceptions import BotoCoreError, ClientError
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import NotFound

from apps.catalog.datasets.service import DatasetError, reference_snapshot
from apps.ct import recipes
from apps.ct.bootstrap import active_champion, timestamp
from common.contracts import conditions, validator
from infrastructure.storage import S3Storage

from . import snapshots
from .revisions import RevisionError

KINDS = ("input_schema", "label_mapping", "calibration")


def check_references(project, document):
    pins = document["bindings"]
    version = snapshot = None
    if pins["champion_version_id"]:
        version = get_object_or_404(project.versions, public_id=pins["champion_version_id"], deletion_requested=False)
    if pins["dataset_id"]:
        snapshot = snapshots.get_snapshot(project, pins["dataset_id"])
    return version, snapshot


def protect_snapshot(project, snapshot_id, kind, public_id):
    try:
        reference_snapshot(project, snapshot_id, kind=kind, public_id=public_id)
    except DatasetError as exc:
        if exc.status == 404:
            raise NotFound() from None
        raise


def read_artifact(artifact, storage):
    raw = storage.read(artifact.uri)
    if hashlib.sha256(raw).hexdigest() != artifact.checksum:
        raise ValueError("Version artifact checksum mismatch.")
    return json.loads(raw)


def version_capabilities(version, snapshot):
    """Match the snapshot against the Version's verified serving artifacts."""
    found = list(version.artifacts.filter(kind__in=KINDS))
    artifacts = {artifact.kind: artifact for artifact in found}
    if len(found) != len(KINDS) or artifacts.keys() != set(KINDS):
        return {}, set()
    storage = S3Storage()
    schema, mapping, calibration = (read_artifact(artifacts[kind], storage) for kind in KINDS)
    if "inputs" in schema:
        features = [field["name"] for field in schema["inputs"]]
    else:
        features = schema.get("x-feature-order", list(schema["properties"]))
    available = set()
    if features == snapshot.features:
        available.add("input_schema_match")
    if len(snapshot.label_classes) == 2 and mapping == dict(zip(("0", "1"), map(str, snapshot.label_classes), strict=True)):
        available.add("class_mapping_match")
    threshold = calibration["decision_threshold"]
    source = calibration["calibration_version"]
    if isinstance(source, str) and source and type(threshold) in (int, float) and 0 <= threshold <= 1:
        available.update(("champion_probability", "threshold"))
    return {"threshold": threshold, "calibration_version": source, "class_mapping": mapping,
            "artifact_checksums": {kind: artifact.checksum for kind, artifact in artifacts.items()}}, available


def assess(project, document, *, published=False, baseline_ready=False):
    result = validator.validate(document, kind="ct.policy")
    errors = result.errors
    digest = validator.checksum(document) if result.valid else None
    unbound = validator.unbound(document) if result.valid else []
    available = set()
    pin = {}
    snapshot = None
    if result.valid:
        version, snapshot = check_references(project, document)
        if published:
            available.add("policy_published")
        if baseline_ready:
            available.add("baseline_computed")
        champion = active_champion(project)
        if champion and version and champion.pk == version.pk:
            available.add("champion_serving")
        if snapshot:
            for purpose in ("reference", "calibration", "replay"):
                if snapshot.split_counts.get(purpose):
                    available.add(f"dataset_{purpose}")
            if snapshot.split_counts.get("initial_train") and snapshot.split_counts.get("validation"):
                available.add("dataset_train")
            if snapshot.split_counts.get("historical_holdout"):
                available.add("dataset_gate_holdout")
            if snapshot.split_counts.get("replay") and len(snapshot.label_classes) == 2:
                available.add("dataset_labels")
        if version and snapshot:
            try:
                pin, supported = version_capabilities(version, snapshot)
            except (ValueError, KeyError, TypeError, AttributeError):
                supported = set()
            except (BotoCoreError, ClientError, TimeoutError):
                raise RevisionError("feature_blocked", "Version artifact storage is unavailable.", 503) from None
            available.update(supported)
        deadline = document["run_limits"]["deadline_at"]
        try:
            if deadline and timestamp(deadline) <= timezone.now():
                raise ValueError
            available.add("run_limits")
        except (ValueError, OverflowError):
            errors = [validator.Issue("invalid_value", "/run_limits/deadline_at", "Use a valid future run deadline.")]
        available.add("label_budget")
        if snapshot:
            available.update(recipes.available(project, document, snapshot))
        if document["compute_budget"]["max_training_jobs"] and document["compute_budget"]["max_vcpu_seconds"]:
            available.add("compute_budget")
    return {
        "valid": not errors, "errors": [asdict(item) for item in errors[:100]],
        "warnings": [asdict(item) for item in result.warnings[:100]],
        "blocked": [{"feature": name, "missing": missing} for name, missing in conditions.blocked(
            available, conditions.REQUESTED["record_only"] if document.get("mode") == "replay" else conditions.FEATURES,
        ).items()],
        "unbound": unbound, "checksum": digest if not errors else None,
    }, available, pin, snapshot


def require_publishable(project, document):
    response, available, _, _ = assess(project, document, published=True)
    if not response["valid"]:
        error = RevisionError("validation_failed", "Check the configuration fields.", 400)
        error.issues = [validator.Issue(**item) for item in response["errors"]]
        raise error
    if document["bindings"]["recipe_id"] and not recipes.bound(project, document):
        raise RevisionError("feature_blocked", "recipe_published is required before binding a Project recipe.", 422)
    required = {"champion_serving", "input_schema_match", "class_mapping_match", "champion_probability", "threshold"}
    if document["mode"] == "replay":
        required.add("dataset_replay")
    if not required <= available:
        missing = ", ".join(sorted(required - available))
        raise RevisionError("feature_blocked", f"Configuration requires {missing}.", 422)

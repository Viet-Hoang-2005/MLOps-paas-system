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


def setup_readiness(project, version=None):
    """Inspect a Version's artifacts and Champion status for the CT Setup readiness table."""
    champion = active_champion(project)
    target = version or champion
    if target is None:
        return {
            "version": None,
            "is_champion": False,
            "ready": False,
            "checks": [
                {"key": "champion_serving", "passed": False, "detail": "No active Champion Version is deployed yet.", "action": "deployments"},
            ],
        }
    is_champion = bool(champion and champion.pk == target.pk)
    storage = S3Storage()
    artifacts = {a.kind: a for a in target.artifacts.filter(kind__in=(*KINDS, "reference_data"))}
    checks = [{
        "key": "champion_serving",
        "passed": is_champion,
        "detail": f"Version {target.version} is serving as Champion." if is_champion else "Deploy this Version as Champion before publishing CT.",
        "action": None if is_champion else "deployments",
    }]

    schema_ok = False
    schema_detail = "Missing input_schema artifact."
    if "input_schema" in artifacts:
        try:
            schema = read_artifact(artifacts["input_schema"], storage)
            features = [f["name"] for f in schema["inputs"]] if "inputs" in schema else schema.get("x-feature-order", list(schema.get("properties", {})))
            if isinstance(features, list) and features:
                schema_ok = True
                schema_detail = f"{len(features)} features declared."
            else:
                schema_detail = "input_schema declares no feature columns."
        except (ValueError, KeyError, TypeError, BotoCoreError, ClientError):
            schema_detail = "input_schema artifact could not be verified."
    checks.append({"key": "input_schema", "passed": schema_ok, "detail": schema_detail, "action": None if schema_ok else "evolution"})

    mapping_ok = False
    mapping_detail = "Missing label_mapping artifact."
    if "label_mapping" in artifacts:
        try:
            mapping = read_artifact(artifacts["label_mapping"], storage)
            if isinstance(mapping, dict) and set(mapping.keys()) == {"0", "1"} and mapping["0"] != mapping["1"]:
                mapping_ok = True
                mapping_detail = f"0 = {mapping['0']}, 1 = {mapping['1']}"
            else:
                mapping_detail = "label_mapping must define binary classes '0' and '1'."
        except (ValueError, KeyError, TypeError, BotoCoreError, ClientError):
            mapping_detail = "label_mapping artifact could not be verified."
    checks.append({"key": "label_mapping", "passed": mapping_ok, "detail": mapping_detail, "action": None if mapping_ok else "evolution"})

    cal_ok = False
    thr_ok = False
    cal_detail = "Missing calibration artifact."
    thr_detail = "Missing decision_threshold in calibration artifact."
    if "calibration" in artifacts:
        try:
            cal = read_artifact(artifacts["calibration"], storage)
            source = cal.get("calibration_version")
            method = cal.get("method") or cal.get("calibration_method") or ""
            score_src = cal.get("score_source") or ""
            if isinstance(source, str) and source:
                cal_ok = True
                extra = " / ".join(p for p in (method, score_src) if p)
                cal_detail = f"{source} ({extra})" if extra else source
            else:
                cal_detail = "calibration artifact is missing calibration_version."
            threshold = cal.get("decision_threshold")
            if type(threshold) in (int, float) and 0 <= threshold <= 1:
                thr_ok = True
                thr_detail = f"decision_threshold = {threshold}"
            else:
                thr_detail = "decision_threshold must be a number in [0, 1]."
        except (ValueError, KeyError, TypeError, BotoCoreError, ClientError):
            cal_detail = "calibration artifact could not be verified."
            thr_detail = "calibration artifact could not be verified."
    checks.append({"key": "calibration", "passed": cal_ok, "detail": cal_detail, "action": None if cal_ok else "evolution"})
    checks.append({"key": "threshold", "passed": thr_ok, "detail": thr_detail, "action": None if thr_ok else "evolution"})

    ref_ok = "reference_data" in artifacts
    checks.append({
        "key": "reference_data",
        "passed": ref_ok,
        "detail": "Reusable reference_data CSV artifact available." if ref_ok else "No reference_data artifact attached (you can still upload a CSV in Datasets).",
        "action": None if ref_ok else "datasets",
        "optional": True,
    })

    required_keys = {"champion_serving", "input_schema", "label_mapping", "calibration", "threshold"}
    ready = all(item["passed"] for item in checks if item["key"] in required_keys)
    return {
        "version": {
            "id": str(target.public_id),
            "version": target.version,
            "flavor": target.flavor,
        },
        "is_champion": is_champion,
        "ready": ready,
        "checks": checks,
    }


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

"""Checksum-pinned recipes and input assembly for automated retraining."""

import csv
import hashlib
import io
import json
from pathlib import Path
from tempfile import SpooledTemporaryFile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from apps.ct.policy import collection_windows, label_rows, support
from ct_statistics import canonical_json
from infrastructure.storage.paths import project_prefix

LIMIT = 512 * 1024**2
PARTITIONS = ("initial_train", "validation", "calibration", "reference", "historical_holdout")
RECIPE_FILES = ("train.py", "config.json", "feature_schema.json", "requirements.txt")


def checksum(value):
    return hashlib.sha256(value).hexdigest()


def store(storage, prefix, name, value, media_type="application/octet-stream"):
    digest = checksum(value)
    stored = storage.put(f"{prefix}/{digest}/{name}", value, media_type)
    if storage.compute_sha256(stored.uri) != digest:
        raise ValueError(f"Stored CT object checksum mismatch: {name}")
    return {"uri": stored.uri, "sha256": digest}


def read(storage, ref, max_bytes=LIMIT):
    data = storage.read(ref["uri"], max_bytes=max_bytes)
    if checksum(data) != ref["sha256"]:
        raise ValueError("CT object checksum mismatch.")
    return data


def csv_reader(data, columns):
    reader = csv.DictReader(io.StringIO(data.decode("utf-8"), newline=""))
    if reader.fieldnames != columns:
        raise ValueError("CT CSV columns differ from the pinned feature schema.")
    return reader


def provision_recipe(storage, prefix, source, recipe, locked, config, reference_predictions, *, recipe_id=None):
    source, recipe = Path(source), Path(recipe)
    manifest = (source / "manifest.json").read_bytes()
    if checksum(manifest) != locked["snapshot_id"]:
        raise ValueError("Automation dataset is not the sealed snapshot in the Pilot lock.")
    data = json.loads(manifest)
    features = [*config["features"], "Label"]
    inputs = {}
    reference_errors = None
    for role in PARTITIONS:
        name = f"{role}.csv"
        path = source / name
        if path.stat().st_size > LIMIT:
            raise ValueError("Automation partition exceeds the supported size.")
        content = path.read_bytes()
        if checksum(content) != data["files"][name]["sha256"]:
            raise ValueError(f"Automation partition checksum mismatch: {role}")
        if role == "reference":
            raw = csv_reader(content, features)
            scored = csv_reader(reference_predictions, [*config["features"], "prediction"])
            rows, errors = 0, 0
            for original, prediction in zip(raw, scored, strict=True):
                if any(original[key] != prediction[key] for key in config["features"]):
                    raise ValueError("Reference scores do not match the sealed source rows.")
                rows += 1
                errors += original["Label"] != prediction["prediction"]
            if not rows:
                raise ValueError("The labeled Reference is empty.")
            reference_errors = {"rows": rows, "errors": errors}
        count = data["partitions"][role]["rows"]
        if storage is not None:
            inputs[role] = {**store(storage, prefix, name, content, "text/csv"), "rows": count}
    files = {}
    for name in RECIPE_FILES:
        path = recipe / name
        if path.stat().st_size > 1024**2:
            raise ValueError(f"Recipe file exceeds 1 MiB: {name}")
        content = path.read_bytes()
        if name == "feature_schema.json" and checksum(content) != locked["champion"]["feature_schema_sha256"]:
            raise ValueError("Recipe schema differs from the locked Champion.")
        files[name] = content
    if recipe_id is not None and checksum(canonical_json({k: checksum(v) for k, v in files.items()})) != recipe_id:
        raise ValueError("Recipe checksum differs from the operator catalog.")
    if storage is not None:
        files = {name: store(storage, prefix, name, value) for name, value in files.items()}
    else:
        files = {}
    return {"inputs": inputs, "files": files, "source_snapshot_id": locked["snapshot_id"]}, reference_errors


def prepared_config(recipe_config, policy):
    config = json.loads(recipe_config)
    config.update(
        train_csv="retrain.csv", retrain_csv="retrain.csv", validation_csv="validation.csv",
        calibration_csv="calibration.csv", report_csv="reference.csv", feature_schema="feature_schema.json",
    )
    if policy["model"] == "baf-mlp":
        config.update(device="cpu", max_threads=4, threshold_strategy=policy["pilot_model"]["threshold_strategy"])
    return canonical_json(config)


def frozen_feedback(run, purpose):
    wanted = run.recipe["feedback"][purpose]
    rows = list(label_rows(collection_windows(run.decision.window), purpose).filter(public_id__in=wanted))
    if [str(row.public_id) for row in rows] != wanted:
        raise ValueError("CT feedback no longer matches the authorized run membership.")
    policy = run.decision.policy.config["pilot_model"]
    if not support(rows, policy["retrain" if purpose == "train" else "gate"]):
        raise ValueError("CT feedback lacks the locked class or row support.")
    return rows


def make_csv(features, rows):
    stream = io.StringIO(newline="")
    writer = csv.DictWriter(stream, [*features, "Label"], lineterminator="\n")
    writer.writeheader()
    for row in rows:
        prediction = row.prediction
        writer.writerow({**{key: prediction.features[key] for key in features}, "Label": prediction.class_mapping[row.true_label]})
    return stream.getvalue().encode()


def append_csv(initial, extra):
    header = extra.split(b"\n", 1)[0]
    # Parse the header instead of comparing line endings or quoting.
    if next(csv.reader(io.StringIO(initial.splitlines()[0].decode("utf-8")))) != next(
        csv.reader(io.StringIO(header.decode("utf-8")))
    ):
        raise ValueError("Training features differ from the locked snapshot.")
    return initial.rstrip(b"\r\n") + b"\n" + extra.split(b"\n", 1)[1]


def prepare_run(run, job, storage):
    policy = run.decision.policy.config
    features = policy["features"]
    prefix = f"{project_prefix(run.project.owner.tenant_id, run.project.public_id)}/ct/runs/{run.public_id}"
    train, gate = (frozen_feedback(run, purpose) for purpose in ("train", "gate"))
    initial = read(storage, run.recipe["inputs"]["initial_train"])
    initial_rows = run.recipe["inputs"]["initial_train"].get("rows")
    if initial_rows is None:
        initial_rows = sum(1 for _ in csv_reader(initial, [*features, "Label"]))
    retrain = append_csv(initial, make_csv(features, train))
    gate_ref = store(storage, prefix, "gate.csv", make_csv(features, gate), "text/csv")
    gate_ref["rows"] = len(gate)
    from apps.training.jobs.storage_scope import expected_training_uris

    uris = expected_training_uris(job, storage.bucket)
    sources = {name: read(storage, ref, 1024**2) for name, ref in run.recipe["files"].items()}
    sources["config.json"] = prepared_config(sources["config.json"], policy)
    with SpooledTemporaryFile(max_size=8 * 1024**2) as stream:
        with ZipFile(stream, "w") as archive:
            for name, value in (
                *sources.items(), ("retrain.csv", retrain),
                *((f"{name}.csv", read(storage, run.recipe["inputs"][name]))
                  for name in ("validation", "calibration", "reference")),
            ):
                archive.writestr(ZipInfo(name), value, compress_type=ZIP_DEFLATED)
        size = stream.tell()
        stream.seek(0)
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
        stream.seek(0)
        storage.upload_fileobj(stream, storage.parse_uri(uris["code"])[1], content_type="application/zip",
                               checksum=digest, size_bytes=size)
    if storage.compute_sha256(uris["code"]) != digest:
        raise ValueError("Retraining Input archive checksum mismatch.")
    return {
        "code": {"uri": uris["code"], "sha256": digest}, "gate": gate_ref, "output_uri": uris["output"],
        "requirements": sources["requirements.txt"].decode(), "retrain_rows": initial_rows + len(train),
        "new_labels": len(train),
    }

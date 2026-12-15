"""Train and score trusted local Champions using the phase 1.1 artifact contract."""

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.special import expit

from models.dataset_snapshot import (
    canonical_json,
    sha256,
    snapshot_manifest,
    verify_payload,
)

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services" / "model-packager" / "src"))
from mlops_calibration import (
    check_calibration_version,
    read_calibration,
    read_class_mapping,
)
from mlops_transformer import (
    ServingTransformer,
    load_raw_schema,
    load_transformer,
    read_payload,
)

TRAIN_FILES = {
    "train": "initial_train.csv", "validation": "validation.csv",
    "calibration": "calibration.csv", "report": "reference.csv",
}


def train_champion(model: str, snapshot: Path, destination: Path, *, feedback=None) -> str | None:
    """Use the same trainer and CSV partitions as Workspace Initial Train or CT retraining."""
    if destination.exists():
        raise FileExistsError(destination)
    manifest = snapshot_manifest(snapshot)
    source = ROOT / "models" / model / "training"
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        staging = Path(tmp).resolve()
        inputs = staging / "input"
        inputs.mkdir()
        for name in ["feature_schema.json", *TRAIN_FILES.values()]:
            shutil.copyfile(verify_payload(snapshot, manifest, name), inputs / name)
        config = json.loads((source / "config.json").read_bytes())
        config.update({f"{role}_csv": name for role, name in TRAIN_FILES.items()})
        retrain_digest = None
        if feedback is not None:
            retrain = inputs / "retrain.csv"
            (inputs / TRAIN_FILES["train"]).rename(retrain)
            if list(pd.read_csv(retrain, nrows=0)) != list(feedback):
                raise ValueError("Training features differ from the locked snapshot.")
            feedback.to_csv(retrain, mode="a", index=False, header=False, lineterminator="\n")
            config.update(train_csv=retrain.name, retrain_csv=retrain.name)
            retrain_digest = sha256(retrain)
        if model == "baf-mlp":
            config.update(device="cpu", max_threads=4, threshold_strategy="f1")
        (inputs / "config.json").write_bytes(canonical_json(config))
        env = dict(os.environ)
        env.pop("MLFLOW_TRACKING_URI", None)
        env.pop("MLFLOW_TRACKING_TOKEN", None)
        env.update(
            SM_CHANNEL_TRAIN=str(inputs), SM_MODEL_DIR=str(staging / "model"),
            SM_OUTPUT_DIR=str(staging / "output"), MLOPS_WORK_DIR=str(staging / "work"),
        )
        subprocess.run([sys.executable, str(source / "train.py")], env=env, check=True, cwd=staging)
        result = staging / "output"
        for path in (staging / "model").iterdir():
            path.rename(result / path.name)
        shutil.copyfile(inputs / "config.json", result / "config.json")
        shutil.copyfile(inputs / "feature_schema.json", result / "feature_schema.json")
        (result / "snapshot.json").write_bytes(canonical_json({
            "snapshot_id": snapshot.name, "schema_sha256": manifest["schema_sha256"],
        }))
        result.rename(destination.resolve())
        return retrain_digest


def score_champion(model: str, directory: Path, manifest: dict, frames: dict[str, pd.DataFrame], *, retrain_digest=None):
    baf = model == "baf-mlp"
    flavor = "pytorch" if baf else "sklearn"
    model_path = directory / ("model.pt" if baf else "model.joblib")
    calibration_path = directory / "calibration.json"
    mapping_path = directory / "label_mapping.json"
    provenance = json.loads((directory / "snapshot.json").read_bytes())
    report = json.loads((directory / "training_report.json").read_bytes())
    config = json.loads((directory / "config.json").read_bytes())
    role = "retrain" if retrain_digest else "train"
    expected = retrain_digest or manifest["partitions"]["initial_train"]["sha256"]
    if (
        provenance["snapshot_id"] != manifest["snapshot_id"]
        or sha256(directory / "feature_schema.json") != provenance["schema_sha256"]
        or provenance["schema_sha256"] != manifest["files"]["feature_schema.json"]["sha256"]
        or report["training_mode"] != ("retrain" if retrain_digest else "initial")
        or report["input_partitions"][role]["sha256"] != expected
        or any(report["input_partitions"][role]["sha256"] != manifest["partitions"][partition]["sha256"]
               for role, partition in (("validation", "validation"),
                                       ("calibration", "calibration"), ("report", "reference")))
        or (baf and (config["threshold_strategy"] != "f1" or report["threshold_strategy"] != "f1"))
    ):
        raise ValueError("Champion must use the intended snapshot, report and initial threshold strategy.")
    calibration = read_calibration(calibration_path, flavor)
    mapping = read_class_mapping(mapping_path)
    if manifest["positive_label"] != mapping["1"]:
        raise ValueError("Champion label mapping differs from the Pilot dataset.")
    check_calibration_version(model_path, mapping, calibration)
    schema = json.loads((directory / "feature_schema.json").read_bytes())
    order = schema["feature_order"]
    numerics = schema["numeric_features"]
    schema_path = directory / "input_schema.json"

    if baf:
        import torch

        torch.set_num_threads(4)
        preprocessor_path = directory / "preprocessor.skops"
        transformer = ServingTransformer(
            load_transformer(read_payload(preprocessor_path), sha256(preprocessor_path)),
            load_raw_schema(schema_path),
        )
        estimator = torch.load(model_path, map_location="cpu", weights_only=False).eval()
    else:
        import joblib

        estimator = joblib.load(model_path)
        if estimator.classes_.tolist() != [0, 1]:
            raise ValueError("Champion must be a binary estimator with class order [0, 1].")

    scores = {}
    for name, frame in frames.items():
        batches = []
        for start in range(0, len(frame), 2048):
            features = frame.iloc[start:start + 2048][order].copy()
            features[numerics] = features[numerics].apply(pd.to_numeric, errors="raise").astype(float)
            if baf:
                with torch.inference_mode():
                    tensor = torch.as_tensor(transformer.transform(features, tensor=True))
                    logits = estimator(tensor).reshape(-1).numpy().astype(float)
                batches.append(expit(logits / calibration["temperature"]))
            else:
                logits = estimator.decision_function(features)
                batches.append(expit(calibration["slope"] * logits + calibration["intercept"]))
        scores[name] = np.concatenate(batches)
        if len(scores[name]) != len(frame) or not np.isfinite(scores[name]).all():
            raise ValueError(f"Missing or nonfinite Champion scores: {name}")
    identity = {
        "model_sha256": sha256(model_path), "calibration_sha256": sha256(calibration_path),
        "input_schema_sha256": sha256(schema_path), "label_mapping_sha256": sha256(mapping_path),
        "feature_schema_sha256": provenance["schema_sha256"],
        "training_config_sha256": sha256(directory / "config.json"),
        "calibration_version": calibration["calibration_version"],
        "decision_threshold": calibration["decision_threshold"],
    }
    if baf:
        identity["transformer_sha256"] = sha256(preprocessor_path)
    return scores, mapping, identity


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", choices=["baf-mlp", "diabetes-logreg"])
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    train_champion(args.model, args.snapshot, args.destination)

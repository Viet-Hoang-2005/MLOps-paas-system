"""UCI Bank Marketing HistGradientBoostingClassifier trainer for MLOps-PaaS workspaces.

Same runner contract as the Diabetes trainer: SM_CHANNEL_TRAIN input, SM_MODEL_DIR /
SM_OUTPUT_DIR / MLOPS_WORK_DIR outputs, optional --retrain_csv / --calibration_csv.
Always trains with Platt calibration on separate partitions (no internal split).
"""

import argparse
import hashlib
import json
import os
import sys
import warnings
from pathlib import Path

# HistGradientBoosting spins one OpenMP thread per host core; on a shared host that turns seconds into minutes.
os.environ.setdefault("OMP_NUM_THREADS", "4")

import joblib
import numpy as np
import pandas as pd
from scipy.special import expit
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.exceptions import ConvergenceWarning
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    balanced_accuracy_score,
    brier_score_loss,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
    roc_curve,
)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

DEFAULTS = {
    "train_csv": "train.csv",
    "retrain_csv": None,
    "validation_csv": "validation.csv",
    "calibration_csv": "calibration.csv",
    "report_csv": "reference.csv",
    "feature_schema": "feature_schema.json",
    "label_column": "y",
    "random_state": 445,
    "learning_rate": 0.05,
    "max_iter": 200,
    "max_leaf_nodes": 15,
    "min_samples_leaf": 40,
    "class_weight": "balanced",
    "early_stopping": False,
}
PARTITION_KEYS = ("validation_csv", "calibration_csv", "report_csv")
CLASSES = ["Not subscribed", "Subscribed"]
LABELS = {"0": 0, "no": 0, "1": 1, "yes": 1}


class TrainingError(RuntimeError):
    """A safe, actionable failure for the training terminal."""


def log(message):
    print(message, flush=True)


def write_json(path, payload):
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8")


def sha256_file(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def input_file(root, name):
    if not isinstance(name, str) or not name.strip():
        raise ValueError("Input paths must be non-empty strings.")
    path = (root / name).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise ValueError(f"Input must be an existing file inside Input: {name}")
    return path


def load_config(root, config_path, overrides):
    supplied = json.loads(input_file(root, config_path).read_text(encoding="utf-8"))
    if not isinstance(supplied, dict) or set(supplied) - set(DEFAULTS):
        raise ValueError("config.json must be an object containing only documented options.")
    config = {**DEFAULTS, **supplied, **overrides}
    for key in ("random_state", "max_iter", "max_leaf_nodes", "min_samples_leaf"):
        if type(config[key]) is not int or config[key] < (0 if key == "random_state" else 1):
            raise ValueError(f"{key} must be an integer (random_state may be zero).")
    if type(config["learning_rate"]) not in (int, float) or not 0 < config["learning_rate"] < float("inf"):
        raise ValueError("learning_rate must be a finite positive number.")
    if config["class_weight"] not in ("balanced", None):
        raise ValueError("class_weight must be 'balanced' or null.")
    if type(config["early_stopping"]) is not bool:
        raise ValueError("early_stopping must be true or false.")
    return config


def load_schema(root, filename):
    payload = json.loads(input_file(root, filename).read_text(encoding="utf-8"))
    numeric, categorical = payload.get("numeric_features"), payload.get("categorical_features")
    if not numeric or not categorical:
        raise ValueError("feature_schema.json must define non-empty numeric_features and categorical_features.")
    order = payload.get("feature_order") or numeric + categorical
    if sorted(order) != sorted(numeric + categorical):
        raise ValueError("feature_order must be the exact union of numeric_features and categorical_features.")
    return numeric, categorical, order


def load_data(path, features, numeric, label_column):
    with path.open(encoding="utf-8-sig") as stream:
        delimiter = ";" if ";" in stream.readline() else ","
    frame = pd.read_csv(path, sep=delimiter, encoding="utf-8-sig", keep_default_na=False)
    frame.columns = [column.strip() for column in frame.columns]
    if set(frame.columns) != {*features, label_column}:
        raise ValueError(f"CSV schema mismatch in {path.name}.")
    labels = frame[label_column].astype(str).str.strip().str.lower().map(LABELS)
    values = frame[numeric].apply(pd.to_numeric, errors="coerce")
    if labels.isna().any() or not np.isfinite(values.to_numpy(dtype=float)).all():
        raise TrainingError(f"Prepared partition contains invalid labels or features: {path.name}")
    clean = frame[features].copy()
    clean[numeric] = values.astype("float64")
    categorical = [column for column in features if column not in numeric]
    clean[categorical] = clean[categorical].astype(str).apply(lambda column: column.str.strip())
    if (clean[categorical] == "").any().any():
        raise TrainingError(f"Prepared partition contains empty categorical values: {path.name}")
    y = labels.to_numpy(dtype=int)
    if set(y) != {0, 1}:
        raise TrainingError(f"{path.name} needs both target classes.")
    return clean, y


def build_pipeline(numeric, categorical, config):
    # One-hot, not HistGradientBoosting's native categorical_features: that option pickles a functools.partial,
    # which the packager's pickle allowlist (model-packager/src/security.py) rejects.
    encode = OneHotEncoder(handle_unknown="ignore", sparse_output=False)
    columns = ColumnTransformer([("num", "passthrough", numeric), ("cat", encode, categorical)])
    classifier = HistGradientBoostingClassifier(
        learning_rate=config["learning_rate"],
        max_iter=config["max_iter"],
        max_leaf_nodes=config["max_leaf_nodes"],
        min_samples_leaf=config["min_samples_leaf"],
        class_weight=config["class_weight"],
        early_stopping=config["early_stopping"],
        random_state=config["random_state"],
    )
    return Pipeline([("columns", columns), ("classifier", classifier)])


def fit_platt(scores, labels):
    calibrator = LogisticRegression(penalty=None, solver="lbfgs", max_iter=1000, tol=1e-9)
    with warnings.catch_warnings():
        warnings.simplefilter("error", ConvergenceWarning)
        try:
            calibrator.fit(scores.reshape(-1, 1), labels)
        except ConvergenceWarning as exc:
            raise TrainingError("Platt scaling did not converge.") from exc
    slope, intercept = float(calibrator.coef_[0, 0]), float(calibrator.intercept_[0])
    if not np.isfinite([slope, intercept]).all() or slope <= 0:
        raise TrainingError("Platt scaling requires a finite positive slope and finite intercept.")
    return slope, intercept


def select_balanced_threshold(labels, probabilities):
    """Maximise TPR - FPR; ties go to lower FPR, then the higher threshold (Diabetes rule)."""
    fpr, tpr, thresholds = roc_curve(labels, probabilities, drop_intermediate=False)
    positives = int((labels == 1).sum())
    negatives = len(labels) - positives

    def rank(recall, false_positive_rate, threshold):
        tp, fp = round(recall * positives), round(false_positive_rate * negatives)
        return tp * negatives - fp * positives, -fp, float(threshold)

    candidates = [rank(r, f, t) for r, f, t in zip(tpr, fpr, thresholds, strict=True) if np.isfinite(t)]
    at_one = probabilities >= 1  # a finite threshold of 1 can mean "all negative"
    candidates.append(rank(at_one[labels == 1].mean(), at_one[labels == 0].mean(), 1))
    return max(candidates)[2]


def evaluate(labels, probabilities, threshold):
    predicted = (probabilities >= threshold).astype(int)
    return {
        "balanced_accuracy": float(balanced_accuracy_score(labels, predicted)),
        "precision": float(precision_score(labels, predicted, zero_division=0)),
        "recall": float(recall_score(labels, predicted, zero_division=0)),
        "f1": float(f1_score(labels, predicted, zero_division=0)),
        "roc_auc": float(roc_auc_score(labels, probabilities)),
        "pr_auc": float(average_precision_score(labels, probabilities)),
        "brier_score": float(brier_score_loss(labels, probabilities)),
        "threshold": float(threshold),
    }


def export_calibration(output_dir, model_path, mapping, parameters):
    identity = json.dumps(
        {"model_sha256": sha256_file(model_path), "class_mapping": mapping, "parameters": parameters},
        sort_keys=True, separators=(",", ":"), allow_nan=False,
    ).encode("utf-8")
    version = f"v1-{hashlib.sha256(identity).hexdigest()}"
    write_json(output_dir / "calibration.json", {**parameters, "calibration_version": version})
    return version


def output_directory(name, input_root):
    value = os.environ.get(name)
    if not value:
        raise ValueError(f"{name} must be configured by the runner (or set for local execution).")
    path = Path(value).resolve()
    if path.is_relative_to(input_root) or input_root.is_relative_to(path):
        raise ValueError(f"{name} must be separate from read-only Input.")
    path.mkdir(parents=True, exist_ok=True)
    return path


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", default="config.json")
    parser.add_argument("--retrain_csv", help="Prepared CSV to use in place of the initial training CSV.")
    parser.add_argument("--calibration_csv", help="Prepared and sealed Calibration CSV.")
    args = parser.parse_args(argv)

    root = Path(os.environ.get("SM_CHANNEL_TRAIN", Path(__file__).parent)).resolve()
    overrides = {key: getattr(args, key) for key in ("retrain_csv", "calibration_csv") if getattr(args, key)}
    config = load_config(root, args.config, overrides)
    numeric, categorical, features = load_schema(root, config["feature_schema"])
    model_dir, output_dir, work_dir = (
        output_directory(name, root) for name in ("SM_MODEL_DIR", "SM_OUTPUT_DIR", "MLOPS_WORK_DIR")
    )
    if any(model_dir.iterdir()):
        raise ValueError("Model output directory must be empty; refusing stale artifacts.")
    os.chdir(work_dir)

    role = "retrain" if config["retrain_csv"] else "train"
    names = {role: config[f"{role}_csv"], **{key.removesuffix("_csv"): config[key] for key in PARTITION_KEYS}}
    paths = {key: input_file(root, name) for key, name in names.items()}
    digests = {key: sha256_file(path) for key, path in paths.items()}
    if len(set(digests.values())) != len(digests):
        raise TrainingError("Train, Validation, Calibration and Report must use distinct CSV partitions.")
    data = {key: load_data(path, features, numeric, config["label_column"]) for key, path in paths.items()}
    (train_x, train_y), (val_x, val_y), (cal_x, cal_y), (report_x, report_y) = (
        data[key] for key in (role, "validation", "calibration", "report")
    )

    log(f"Training HistGradientBoostingClassifier on train_rows={len(train_y)}...")
    pipeline = build_pipeline(numeric, categorical, config).fit(train_x, train_y)
    slope, intercept = fit_platt(pipeline.decision_function(cal_x), cal_y)
    val_probs = expit(slope * pipeline.decision_function(val_x) + intercept)
    threshold = select_balanced_threshold(val_y, val_probs)
    report_probs = expit(slope * pipeline.decision_function(report_x) + intercept)
    metrics = evaluate(report_y, report_probs, threshold)
    metrics["brier_before_calibration"] = float(brier_score_loss(report_y, pipeline.predict_proba(report_x)[:, 1]))

    model_path = model_dir / "model.joblib"
    joblib.dump(pipeline, model_path)
    if not np.allclose(joblib.load(model_path).decision_function(report_x), pipeline.decision_function(report_x)):
        model_path.unlink()
        raise TrainingError("Exported model prediction parity failed.")

    mapping = {str(index): label for index, label in enumerate(CLASSES)}
    write_json(output_dir / "label_mapping.json", mapping)
    version = export_calibration(
        output_dir, model_path, mapping, {"slope": slope, "intercept": intercept, "decision_threshold": threshold}
    )
    properties = {**{c: {"type": "number"} for c in numeric}, **{c: {"type": "string"} for c in categorical}}
    write_json(output_dir / "input_schema.json", {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "type": "object",
        "properties": {c: properties[c] for c in features},
        "required": features,
        "additionalProperties": False,
        "x-feature-order": features,
    })
    write_json(output_dir / "metrics.json", metrics)
    write_json(output_dir / "params.json", {
        **config, "algorithm": "hist_gradient_boosting", "flavor": "sklearn", "feature_count": len(features),
        "train_rows": len(train_y), "calibration_version": version,
    })
    report = {
        "calibration_version": version,
        "training_mode": "retrain" if role == "retrain" else "initial",
        "input_partitions": {
            key: {"path": names[key], "sha256": digests[key], "rows": len(data[key][1])} for key in digests
        },
    }
    write_json(output_dir / "training_report.json", report)
    write_json(output_dir / "model_insights.json", report)
    log("Training complete: " + json.dumps(metrics, allow_nan=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        known = (ValueError, TypeError, FileNotFoundError, TrainingError)
        log(f"ERROR: {error}" if isinstance(error, known) else f"ERROR: training failed ({type(error).__name__}).")
        sys.exit(1)

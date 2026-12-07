"""Bank Account Fraud (BAF-MLP) PyTorch + skops Transformer trainer for MLOps-PaaS."""

import argparse
import copy
import csv
import hashlib
import importlib.metadata
import json
import math
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from scipy.optimize import minimize_scalar
from scipy.special import expit
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    brier_score_loss,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
    roc_curve,
)
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OrdinalEncoder, StandardScaler
from skops.io import dump as skops_dump
from skops.io import get_untrusted_types
from skops.io import load as skops_load
from torch import nn
from torch.utils.data import DataLoader, TensorDataset

DEFAULTS = {
    "train_csv": "data/training_data.csv",
    "feature_schema": "feature_schema.json",
    "label_column": "fraud_bool",
    "split_column": "month",
    "train_months": [0, 1, 2, 3],
    "validation_months": [4],
    "test_months": [5],
    "seed": 42,
    "device": "auto",
    "max_threads": None,
    "batch_size": 2048,
    "max_epochs": 30,
    "learning_rate": 0.001,
    "weight_decay": 0.0001,
    "early_stopping_patience": 5,
    "hidden_dim_1": 128,
    "hidden_dim_2": 64,
    "dropout": 0.2,
    "threshold_strategy": "f1",
    "target_fpr": 0.05,
    "calibration_enabled": False,
    "retrain_csv": None,
    "validation_csv": None,
    "calibration_csv": None,
    "report_csv": None,
}

PARTITION_KEYS = ("validation_csv", "calibration_csv", "report_csv")

CLASSES = ("Legitimate", "Fraud")
ALLOWED_THRESHOLD_STRATEGIES = {"f1", "fpr_5pct"}
SAFE_SKOPS_MODULES = ("sklearn.", "numpy.", "builtins.")
CATEGORY_NULL_TOKENS = ("", "nan", "none", "null")


class TrainingError(RuntimeError):
    """A safe, actionable failure for the training terminal."""


def log(message: str) -> None:
    print(message, flush=True)


def write_json(path: Path, payload: object) -> None:
    path.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False, allow_nan=False) + "\n",
        encoding="utf-8",
    )


def export_calibration(output_dir, model_path, mapping, parameters):
    with model_path.open("rb") as stream:
        model_digest = hashlib.file_digest(stream, "sha256").hexdigest()
    identity = json.dumps(
        {"model_sha256": model_digest, "class_mapping": mapping, "parameters": parameters},
        sort_keys=True, separators=(",", ":"), allow_nan=False,
    ).encode("utf-8")
    version = f"v1-{hashlib.sha256(identity).hexdigest()}"
    write_json(output_dir / "calibration.json", {**parameters, "calibration_version": version})
    return version


def reliability_report(output_dir, labels, raw, calibrated):
    from matplotlib.backends.backend_agg import FigureCanvasAgg
    from matplotlib.figure import Figure
    from sklearn.calibration import calibration_curve

    figure = Figure(figsize=(6, 5), layout="constrained")
    FigureCanvasAgg(figure)
    axis = figure.subplots()
    axis.plot([0, 1], [0, 1], linestyle="--", color="gray", label="Perfect calibration")
    scores = {}
    for name, probabilities in (("before", raw), ("after", calibrated)):
        observed, predicted = calibration_curve(labels, probabilities, n_bins=10, strategy="quantile")
        axis.plot(predicted, observed, marker="o", label=name.capitalize())
        scores[f"brier_{name}"] = float(brier_score_loss(labels, probabilities))
    axis.set(xlabel="Mean predicted probability", ylabel="Observed positive fraction", xlim=(0, 1), ylim=(0, 1))
    axis.legend()
    figure.savefig(output_dir / "calibration_reliability.png", dpi=120)
    return scores


def file_sha256(stream) -> str:
    digest = hashlib.sha256()
    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
        digest.update(chunk)
    return digest.hexdigest()


def input_file(root: Path, value: str) -> Path:
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Input paths must be non-empty strings.")
    path = (root / value).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise ValueError(f"Input must be an existing file inside Input: {value}")
    return path


def _validate_month_list(value: object, key: str) -> list[int]:
    if not isinstance(value, list) or not value:
        raise ValueError(f"{key} must be a non-empty list of integer months.")
    result: list[int] = []
    for item in value:
        if type(item) is not int or item < 0:
            raise ValueError(f"{key} entries must be non-negative integers.")
        if item not in result:
            result.append(item)
    return result


def load_config(root: Path, config_path: str, overrides: dict | None = None) -> dict:
    supplied = json.loads(input_file(root, config_path).read_text(encoding="utf-8"))
    if not isinstance(supplied, dict) or set(supplied) - set(DEFAULTS):
        raise ValueError("config.json must be an object containing only documented options.")
    config = {**DEFAULTS, **supplied, **(overrides or {})}
    if type(config["calibration_enabled"]) is not bool:
        raise ValueError("calibration_enabled must be a boolean.")

    for key in ("label_column", "split_column"):
        value = config[key]
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"{key} is required.")
        config[key] = value.strip()
    if config["label_column"] == config["split_column"]:
        raise ValueError("label_column and split_column must be distinct.")

    if not isinstance(config["device"], str) or config["device"] not in {"auto", "cpu", "cuda"}:
        raise ValueError("device must be auto, cpu or cuda.")
    if (
        not isinstance(config["threshold_strategy"], str)
        or config["threshold_strategy"] not in ALLOWED_THRESHOLD_STRATEGIES
    ):
        raise ValueError("threshold_strategy must be 'f1' or 'fpr_5pct'.")

    for key in ("train_months", "validation_months", "test_months"):
        config[key] = _validate_month_list(config[key], key)
    train_set = set(config["train_months"])
    val_set = set(config["validation_months"])
    test_set = set(config["test_months"])
    if train_set & val_set or train_set & test_set or val_set & test_set:
        raise ValueError("train_months, validation_months, and test_months must be disjoint.")

    if type(config["seed"]) is not int or config["seed"] < 0 or config["seed"] > np.iinfo(np.uint32).max:
        raise ValueError("seed must be an unsigned 32-bit integer.")
    for key in (
        "batch_size",
        "max_epochs",
        "early_stopping_patience",
        "hidden_dim_1",
        "hidden_dim_2",
    ):
        if type(config[key]) is not int or config[key] < 1:
            raise ValueError(f"{key} must be a positive integer.")
    if config["max_threads"] is not None and (type(config["max_threads"]) is not int or config["max_threads"] < 1):
        raise ValueError("max_threads must be null or a positive integer.")

    for key, low, high, low_inclusive in (
        ("learning_rate", 0.0, float("inf"), False),
        ("weight_decay", 0.0, float("inf"), True),
        ("dropout", 0.0, 1.0, True),
        ("target_fpr", 0.0, 1.0, False),
    ):
        value = config[key]
        if type(value) not in (int, float) or not math.isfinite(float(value)):
            raise ValueError(f"{key} must be a finite number.")
        numeric = float(value)
        lower_ok = numeric >= low if low_inclusive else numeric > low
        upper_ok = numeric < high
        if not (lower_ok and upper_ok):
            raise ValueError(f"{key} is out of allowed range.")
        config[key] = numeric

    return config


def load_schema(root: Path, schema_path: str) -> tuple[list[str], list[str], list[str]]:
    payload = json.loads(input_file(root, schema_path).read_text(encoding="utf-8"))
    if not isinstance(payload, dict):
        raise TypeError("feature_schema.json must be a JSON object.")
    feature_order = payload.get("feature_order")
    numeric_cols = payload.get("numeric_features")
    categorical_cols = payload.get("categorical_features")
    for field_name, items in (
        ("feature_order", feature_order),
        ("numeric_features", numeric_cols),
        ("categorical_features", categorical_cols),
    ):
        if (
            not isinstance(items, list)
            or not items
            or any(not isinstance(item, str) or not item.strip() for item in items)
        ):
            raise ValueError(f"{field_name} must be a non-empty list of column names.")
        if len(set(items)) != len(items):
            raise ValueError(f"{field_name} contains duplicate feature names.")
    if set(numeric_cols) & set(categorical_cols):
        raise ValueError("numeric_features and categorical_features must not overlap.")
    if set(feature_order) != set(numeric_cols) | set(categorical_cols):
        raise ValueError("feature_order must match numeric_features + categorical_features.")
    return list(numeric_cols), list(categorical_cols), list(feature_order)


def _parse_binary_label(series: pd.Series) -> pd.Series:
    numeric = pd.to_numeric(series, errors="coerce")
    mapped = pd.Series(np.nan, index=series.index, dtype="float64")
    valid_num = numeric.isin([0, 1])
    mapped.loc[valid_num] = numeric.loc[valid_num]
    text = series.astype("string").str.strip().str.lower()
    mapped.loc[text.isin(["legitimate", "benign", "false", "no"])] = 0.0
    mapped.loc[text.isin(["fraud", "attack", "true", "yes"])] = 1.0
    return mapped


def load_data(
    path: Path,
    numeric_cols: list[str],
    categorical_cols: list[str],
    feature_order: list[str],
    config: dict,
    *,
    prepared: bool = False,
) -> tuple[pd.DataFrame, dict]:
    with path.open(encoding="utf-8-sig", newline="") as stream:
        header = next(csv.reader(stream), [])
    columns = [col.strip() for col in header]
    if len(set(columns)) != len(columns):
        raise ValueError("Duplicate CSV columns after trimming whitespace.")

    label_col = config["label_column"]
    split_col = config["split_column"]
    if label_col in feature_order or split_col in feature_order:
        raise ValueError("label_column and split_column cannot be listed in feature_schema.")
    expected = set(feature_order) | {label_col}
    if not prepared:
        expected.add(split_col)
    if not expected.issubset(columns) or (prepared and expected != set(columns)):
        missing = sorted(expected - set(columns))
        extra = sorted(set(columns) - expected) if prepared else []
        raise ValueError(f"CSV schema mismatch: missing={missing}, extra={extra}")

    frame = pd.read_csv(
        path,
        encoding="utf-8-sig",
        usecols=lambda c: c.strip() in expected,
        dtype={col: "string" for col in header if col.strip() in categorical_cols},
        keep_default_na=False,
        low_memory=False,
    )
    frame.columns = [col.strip() for col in frame.columns]
    input_rows = len(frame)

    labels = _parse_binary_label(frame[label_col])
    valid = labels.notna()
    if prepared:
        if not valid.all():
            raise ValueError(f"Prepared partition contains invalid labels: {path.name}")
    else:
        months = pd.to_numeric(frame[split_col], errors="coerce")
        valid &= months.notna() & np.isfinite(months) & (months == np.floor(months))

    clean = frame.loc[valid, feature_order].copy()
    for col in numeric_cols:
        series = pd.to_numeric(clean[col], errors="coerce").astype("float64")
        clean[col] = series.where(np.isfinite(series), np.nan)
    for col in categorical_cols:
        text = clean[col].astype("string").str.strip()
        clean[col] = text.mask(text.str.lower().isin(CATEGORY_NULL_TOKENS))
        clean[col] = clean[col].astype("object").where(clean[col].notna(), np.nan)

    clean[label_col] = labels.loc[valid].astype(int).to_numpy()
    if not prepared:
        clean[split_col] = months.loc[valid].astype(int).to_numpy()

    stats = {
        "input_rows": input_rows,
        "invalid_rows_removed": int((~valid).sum()),
        "clean_rows": len(clean),
    }
    return clean.reset_index(drop=True), stats


def split_by_month(clean: pd.DataFrame, config: dict) -> dict[str, pd.DataFrame]:
    split_col = config["split_column"]
    label_col = config["label_column"]
    partitions = {
        "train": clean.loc[clean[split_col].isin(config["train_months"])].reset_index(drop=True),
        "validation": clean.loc[clean[split_col].isin(config["validation_months"])].reset_index(drop=True),
        "test": clean.loc[clean[split_col].isin(config["test_months"])].reset_index(drop=True),
    }
    for name, part in partitions.items():
        if part.empty:
            raise ValueError(f"{name} split is empty for configured months {config[f'{name}_months']}.")
        classes_present = set(part[label_col].unique().tolist())
        if classes_present != {0, 1}:
            raise ValueError(f"{name} split must contain both classes 0 and 1 (found {sorted(classes_present)}).")
    return partitions


def load_prepared_partitions(
    root: Path,
    config: dict,
    numeric_cols: list[str],
    categorical_cols: list[str],
    feature_order: list[str],
) -> tuple[dict[str, pd.DataFrame], dict, dict]:
    roles = ("retrain" if config["retrain_csv"] is not None else "train", "validation", "calibration", "report")
    paths = [input_file(root, config[f"{role}_csv"]) for role in roles]
    parts, inputs, stats = {}, {}, {}
    for role, path in zip(roles, paths, strict=True):
        with path.open("rb") as stream:
            digest = file_sha256(stream)
        if any(entry["sha256"] == digest for entry in inputs.values()):
            raise TrainingError("Train, Validation, Calibration and Report must use distinct CSV partitions.")
        part, cleaning = load_data(path, numeric_cols, categorical_cols, feature_order, config, prepared=True)
        if set(part["Label"]) != {0, 1}:
            raise TrainingError(f"{role} must contain both classes 0 and 1.")
        parts[role] = part
        inputs[role] = {"path": config[f"{role}_csv"], "sha256": digest, "rows": len(part)}
        stats[role] = cleaning
    return parts, inputs, stats


def set_seed(seed: int) -> None:
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)
        torch.backends.cudnn.deterministic = True
        torch.backends.cudnn.benchmark = False


def cpu_threads(requested: int | None = None, cgroup_root: Path = Path("/sys/fs/cgroup")) -> int:
    limits = [os.cpu_count() or 1]
    if hasattr(os, "sched_getaffinity"):
        limits.append(len(os.sched_getaffinity(0)))
    try:
        quota, period = (cgroup_root / "cpu.max").read_text().split()
        if quota != "max":
            limits.append(max(1, math.floor(int(quota) / int(period))))
    except (OSError, ValueError, ZeroDivisionError):
        pass
    for folder in (cgroup_root / "cpu", cgroup_root / "cpu,cpuacct", cgroup_root):
        try:
            quota = int((folder / "cpu.cfs_quota_us").read_text())
            period = int((folder / "cpu.cfs_period_us").read_text())
            if quota > 0:
                limits.append(max(1, math.floor(quota / period)))
        except (OSError, ValueError, ZeroDivisionError):
            continue
    if requested is not None:
        limits.append(requested)
    return max(1, min(limits))


def select_device(requested: str) -> torch.device:
    if requested == "cpu":
        return torch.device("cpu")
    executable = shutil.which("nvidia-smi")
    if executable is None:
        if requested == "cuda":
            raise TrainingError("CUDA requested but NVIDIA tooling is unavailable.")
        return torch.device("cpu")
    try:
        result = subprocess.run(
            [executable, "--query-gpu=uuid", "--format=csv,noheader"],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise TrainingError("NVIDIA probe failed; select CPU explicitly if intended.") from exc
    output = result.stdout.strip()
    if "no devices were found" in (output + result.stderr).lower():
        output = ""
    elif result.returncode:
        raise TrainingError("NVIDIA probe failed; refusing an implicit CPU fallback.")
    devices = output.splitlines() if output else []
    if len(devices) > 1:
        raise TrainingError("Expected at most one GPU visible to the training container.")
    if (not devices or not torch.cuda.is_available()) and requested == "cuda":
        raise TrainingError("CUDA requested but no GPU is visible to PyTorch.")
    return torch.device("cuda" if devices and torch.cuda.is_available() else "cpu")


class Tracking:
    """Only supported job-scoped MLflow calls; no fluent/global run lifecycle."""

    def __init__(self) -> None:
        self.client = None
        self.run_id = None
        self.warning = None
        uri = os.environ.get("MLFLOW_TRACKING_URI", "").strip()
        if not uri:
            return
        os.environ["MLFLOW_HTTP_REQUEST_TIMEOUT"] = "5"
        os.environ["MLFLOW_HTTP_REQUEST_MAX_RETRIES"] = "0"
        try:
            from mlflow.tracking import MlflowClient

            sdk_uri = uri.rstrip("/").removesuffix("/api/2.0/mlflow")
            self.client = MlflowClient(tracking_uri=sdk_uri)
            run = self.client.create_run("0", tags={"mlflow.runName": "baf-mlp"})
            self.run_id = run.info.run_id
        except Exception as exc:
            self.disable(exc)

    def disable(self, exc: Exception) -> None:
        self.warning = f"MLflow tracking disabled ({type(exc).__name__}); local JSON output remains enabled."
        log("WARNING: " + self.warning)
        self.client = None

    def send(self, metrics: dict | None = None, params: dict | None = None, step: int = 0) -> None:
        if self.client is None:
            return
        try:
            from mlflow.entities import Metric, Param

            timestamp = int(time.time() * 1000)
            self.client.log_batch(
                self.run_id,
                metrics=[Metric(k, float(v), timestamp, step) for k, v in (metrics or {}).items()],
                params=[Param(k, str(v)) for k, v in (params or {}).items()],
            )
        except Exception as exc:
            self.disable(exc)


def build_preprocessor(numeric_cols: list[str], categorical_cols: list[str]) -> ColumnTransformer:
    """Construct a ColumnTransformer strictly from mlops_transformer-approved steps."""
    numeric_pipe = Pipeline([
        ("imputer", SimpleImputer(strategy="median")),
        ("scaler", StandardScaler()),
    ])
    categorical_pipe = Pipeline([
        ("imputer", SimpleImputer(strategy="constant", fill_value="missing")),
        (
            "encoder",
            OrdinalEncoder(handle_unknown="use_encoded_value", unknown_value=-1),
        ),
    ])
    return ColumnTransformer(
        transformers=[
            ("num", numeric_pipe, numeric_cols),
            ("cat", categorical_pipe, categorical_cols),
        ],
        remainder="drop",
    )


def build_mlp_model(input_dim: int, hidden_dim_1: int, hidden_dim_2: int, dropout: float) -> nn.Sequential:
    """Construct pure nn.Sequential MLP so torch.load works cleanly in Model Packager."""
    return nn.Sequential(
        nn.Linear(input_dim, hidden_dim_1),
        nn.ReLU(),
        nn.Dropout(dropout),
        nn.Linear(hidden_dim_1, hidden_dim_2),
        nn.ReLU(),
        nn.Dropout(dropout),
        nn.Linear(hidden_dim_2, 1),
    )


def _predict_scores(
    model: nn.Module, features: np.ndarray, batch_size: int, device: torch.device, *, raw: bool = False
) -> np.ndarray:
    model.eval()
    outputs: list[np.ndarray] = []
    with torch.no_grad():
        for start in range(0, len(features), batch_size):
            batch = torch.from_numpy(features[start : start + batch_size]).to(device)
            logits = model(batch)
            scores = logits if raw else torch.sigmoid(logits)
            outputs.append(scores.cpu().numpy().ravel())
    return np.concatenate(outputs) if outputs else np.empty(0, dtype=np.float32)


def _predict_probs(model: nn.Module, features: np.ndarray, batch_size: int, device: torch.device) -> np.ndarray:
    return _predict_scores(model, features, batch_size, device)


def fit_temperature(logits: np.ndarray, labels: np.ndarray) -> float:
    if set(labels) != {0, 1} or not np.isfinite(logits).all():
        raise TrainingError("Temperature scaling needs finite logits and both label classes.")
    signed_logits = np.where(labels == 1, -logits, logits).astype(np.float64)

    def log_loss(log_temperature):
        return float(np.logaddexp(0, signed_logits / math.exp(log_temperature)).mean())

    result = minimize_scalar(log_loss, method="bounded", bounds=(-12.0, 12.0))
    if not result.success or not math.isfinite(result.fun):
        raise TrainingError("Temperature scaling did not converge to a finite solution.")
    return math.exp(result.x)


def find_f1_threshold(y_true: np.ndarray, y_probs: np.ndarray) -> tuple[float, float]:
    best_threshold, best_f1 = 0.5, -1.0
    for threshold in np.linspace(0.05, 0.95, 91):
        preds = (y_probs >= threshold).astype(int)
        score = float(f1_score(y_true, preds, zero_division=0))
        if score > best_f1:
            best_f1 = score
            best_threshold = round(float(threshold), 4)
    return best_threshold, best_f1


def find_fpr_threshold(y_true: np.ndarray, y_probs: np.ndarray, target_fpr: float = 0.05) -> tuple[float | None, float]:
    fprs, tprs, thresholds = roc_curve(y_true, y_probs, drop_intermediate=False)
    valid = np.isfinite(thresholds) & (fprs <= target_fpr)
    if not np.any(valid):
        # Only the ROC point that predicts no positives meets the target.
        return None, 0.0
    best_tpr = float(np.max(tprs[valid]))
    candidates = thresholds[valid & (tprs == best_tpr)]
    threshold = float(np.min(candidates))
    predictions = y_probs >= threshold
    if float(predictions[y_true == 0].mean()) > target_fpr:
        return None, 0.0
    return threshold, float(predictions[y_true == 1].mean())


def compute_metrics(y_true: np.ndarray, y_probs: np.ndarray, threshold: float, target_fpr: float) -> dict[str, float]:
    preds = (y_probs >= threshold).astype(int)
    _, recall_at_fpr = find_fpr_threshold(y_true, y_probs, target_fpr=target_fpr)
    return {
        "accuracy": round(float(accuracy_score(y_true, preds)), 6),
        "roc_auc": round(float(roc_auc_score(y_true, y_probs)), 6),
        "pr_auc": round(float(average_precision_score(y_true, y_probs)), 6),
        "f1": round(float(f1_score(y_true, preds, zero_division=0)), 6),
        "precision": round(float(precision_score(y_true, preds, zero_division=0)), 6),
        "recall": round(float(recall_score(y_true, preds, zero_division=0)), 6),
        "fpr": float(preds[y_true == 0].mean()),
        "brier_score": round(float(brier_score_loss(y_true, y_probs)), 6),
        "recall_at_5pct_fpr": round(float(recall_at_fpr), 6),
        "threshold": float(threshold),
    }


def compute_age_fairness(y_true: np.ndarray, y_probs: np.ndarray, ages: np.ndarray, threshold: float) -> dict:
    preds = (y_probs >= threshold).astype(int)
    groups = {}
    for label, mask in (("older_gte_50", ages >= 50), ("younger_lt_50", ages < 50)):
        count = int(mask.sum())
        if count == 0:
            groups[label] = {"rows": 0, "tpr": None, "fpr": None}
            continue
        yt, yp = y_true[mask], preds[mask]
        positives = int((yt == 1).sum())
        negatives = int((yt == 0).sum())
        tpr = float(((yp == 1) & (yt == 1)).sum() / positives) if positives else None
        fpr = float(((yp == 1) & (yt == 0)).sum() / negatives) if negatives else None
        groups[label] = {
            "rows": count,
            "tpr": round(tpr, 6) if tpr is not None else None,
            "fpr": round(fpr, 6) if fpr is not None else None,
        }
    fpr_old = groups["older_gte_50"]["fpr"]
    fpr_young = groups["younger_lt_50"]["fpr"]
    fpr_ratio = None
    if fpr_old is not None and fpr_young is not None and max(fpr_old, fpr_young) > 0:
        fpr_ratio = round(min(fpr_old, fpr_young) / max(fpr_old, fpr_young), 6)
    return {**groups, "fpr_ratio_age_50": fpr_ratio}


def extract_feature_importance(model: nn.Sequential, transformed_names: list[str]) -> dict[str, float]:
    first_linear = next(module for module in model if isinstance(module, nn.Linear))
    weights = first_linear.weight.detach().cpu().numpy()
    norms = np.linalg.norm(weights, ord=2, axis=0)
    total = float(norms.sum()) or 1.0
    return {
        name: round(float(score / total), 6)
        for name, score in zip(transformed_names, norms, strict=True)
    }


def verify_skops_parity(skops_path: Path, sample_df: pd.DataFrame, expected: np.ndarray) -> None:
    untrusted = get_untrusted_types(file=skops_path)
    disallowed = [t for t in untrusted if not t.startswith(SAFE_SKOPS_MODULES)]
    if disallowed:
        raise TrainingError(f"Preprocessor contains disallowed serialized types: {disallowed}")
    restored = skops_load(skops_path, trusted=untrusted)
    actual = np.asarray(restored.transform(sample_df), dtype=np.float32)
    if actual.shape != expected.shape or not np.allclose(actual, expected, rtol=1e-6, atol=1e-6):
        skops_path.unlink(missing_ok=True)
        raise TrainingError("Exported preprocessor.skops transform parity failed.")


def verify_pytorch_parity(model_path: Path, model: nn.Module, sample_x: np.ndarray) -> None:
    restored = torch.load(model_path, map_location="cpu")
    restored.eval()
    tensor = torch.from_numpy(sample_x)
    with torch.no_grad():
        expected = model(tensor).cpu().numpy()
        actual = restored(tensor).cpu().numpy()
    if actual.shape != expected.shape or not np.allclose(actual, expected, rtol=1e-6, atol=1e-6):
        model_path.unlink(missing_ok=True)
        raise TrainingError("Exported model.pt prediction parity failed.")


def output_directory(name: str, input_root: Path) -> Path:
    value = os.environ.get(name)
    if not value:
        raise ValueError(f"{name} must be configured by the runner (or set for local execution).")
    path = Path(value).resolve()
    if path.is_relative_to(input_root) or input_root.is_relative_to(path):
        raise ValueError(f"{name} must be separate from read-only Input.")
    path.mkdir(parents=True, exist_ok=True)
    return path


def main(argv=None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", default="config.json", help="Configuration file inside SM_CHANNEL_TRAIN.")
    parser.add_argument("--retrain_csv", help="Prepared CSV to use in place of the initial training CSV.")
    parser.add_argument("--calibration_csv", help="Prepared and sealed Calibration CSV.")
    args = parser.parse_args(argv)

    root = Path(os.environ.get("SM_CHANNEL_TRAIN", Path(__file__).parent)).resolve()
    overrides = {key: getattr(args, key) for key in ("retrain_csv", "calibration_csv") if getattr(args, key) is not None}
    config = load_config(root, args.config, overrides)
    prepared = any(config[key] is not None for key in ("retrain_csv", *PARTITION_KEYS))
    if prepared:
        if not all(isinstance(config[key], str) and config[key].strip() for key in PARTITION_KEYS):
            raise ValueError("Configure validation_csv, calibration_csv, and report_csv together.")
        config.update(label_column="Label", calibration_enabled=True)
    numeric_cols, categorical_cols, feature_order = load_schema(root, config["feature_schema"])
    model_dir = output_directory("SM_MODEL_DIR", root)
    output_dir = output_directory("SM_OUTPUT_DIR", root)
    work_dir = output_directory("MLOPS_WORK_DIR", root)
    if len({model_dir, output_dir, work_dir}) != 3 or any(
        a.is_relative_to(b) for a in (model_dir, output_dir, work_dir) for b in (model_dir, output_dir, work_dir) if a != b
    ):
        raise ValueError("Model, Output and Work must be separate directories.")
    if any(model_dir.iterdir()):
        raise ValueError("Model output directory must be empty; refusing stale artifacts.")
    os.chdir(work_dir)

    set_seed(config["seed"])
    threads = cpu_threads(config["max_threads"])
    torch.set_num_threads(threads)
    device = select_device(config["device"])

    inputs = None
    calibration_df = None
    label_col = config["label_column"]
    if prepared:
        parts, inputs, stats = load_prepared_partitions(root, config, numeric_cols, categorical_cols, feature_order)
        train_role = "retrain" if config["retrain_csv"] is not None else "train"
        train_df, val_df = parts[train_role], parts["validation"]
        calibration_df, test_df = parts["calibration"], parts["report"]
        input_checksum = inputs[train_role]["sha256"]
    else:
        csv_path = input_file(root, config["train_csv"])
        clean, stats = load_data(csv_path, numeric_cols, categorical_cols, feature_order, config)
        parts = split_by_month(clean, config)
        train_df, val_df, test_df = parts["train"], parts["validation"], parts["test"]
        with csv_path.open("rb") as stream:
            input_checksum = file_sha256(stream)
    log("Data preparation: " + json.dumps(stats, allow_nan=False))

    if config["calibration_enabled"] and not prepared:
        try:
            val_df, calibration_df = train_test_split(
                val_df, test_size=0.5, stratify=val_df[label_col], random_state=config["seed"],
            )
        except ValueError as exc:
            raise TrainingError("Cannot split validation months into Validation and Calibration.") from exc
        if any(set(frame[label_col]) != {0, 1} for frame in (val_df, calibration_df)):
            raise TrainingError("Validation and Calibration must each contain both classes.")
        parts["validation"] = val_df
    preprocessor = build_preprocessor(numeric_cols, categorical_cols)
    train_x = np.asarray(preprocessor.fit_transform(train_df[feature_order]), dtype=np.float32)
    val_x = np.asarray(preprocessor.transform(val_df[feature_order]), dtype=np.float32)
    test_x = np.asarray(preprocessor.transform(test_df[feature_order]), dtype=np.float32)

    train_y = train_df[label_col].to_numpy(dtype=np.float32)
    val_y = val_df[label_col].to_numpy(dtype=int)
    test_y = test_df[label_col].to_numpy(dtype=int)

    tracking = Tracking()
    versions = {
        f"version_{name}": importlib.metadata.version(name)
        for name in ("torch", "scikit-learn", "skops", "pandas", "numpy", "mlflow")
    }
    pos_count = int((train_y == 1).sum())
    neg_count = int((train_y == 0).sum())
    pos_weight_val = float(neg_count / max(1, pos_count))

    params = {
        **config,
        **versions,
        "algorithm": "pytorch_mlp",
        "flavor": "pytorch",
        "resolved_device": str(device),
        "max_threads": threads,
        "feature_count": len(feature_order),
        "numeric_feature_count": len(numeric_cols),
        "categorical_feature_count": len(categorical_cols),
        "transformed_feature_count": int(train_x.shape[1]),
        "train_rows": len(train_y),
        "validation_rows": len(val_y),
        "test_rows": len(test_y),
        "pos_weight": round(pos_weight_val, 4),
        "input_sha256": input_checksum,
    }
    tracking.send(params=params)

    log(
        f"Training BAF-MLP on {device}, threads={threads}, train_rows={len(train_y)}, "
        f"val_rows={len(val_y)}, test_rows={len(test_y)}"
    )
    start_time = time.time()
    model = build_mlp_model(
        train_x.shape[1],
        config["hidden_dim_1"],
        config["hidden_dim_2"],
        config["dropout"],
    ).to(device)
    criterion = nn.BCEWithLogitsLoss(
        pos_weight=torch.tensor([pos_weight_val], dtype=torch.float32, device=device)
    )
    optimizer = torch.optim.AdamW(
        model.parameters(),
        lr=config["learning_rate"],
        weight_decay=config["weight_decay"],
    )
    train_loader = DataLoader(
        TensorDataset(torch.from_numpy(train_x), torch.from_numpy(train_y).unsqueeze(1)),
        batch_size=config["batch_size"],
        shuffle=True,
    )

    best_val_pr_auc = -1.0
    best_epoch = 0
    epochs_without_improvement = 0
    best_state_dict = copy.deepcopy(model.state_dict())
    history: list[dict[str, float | int]] = []

    for epoch in range(1, config["max_epochs"] + 1):
        model.train()
        running_loss = 0.0
        seen = 0
        for batch_x, batch_y in train_loader:
            batch_x, batch_y = batch_x.to(device), batch_y.to(device)
            optimizer.zero_grad()
            logits = model(batch_x)
            loss = criterion(logits, batch_y)
            loss.backward()
            optimizer.step()
            running_loss += float(loss.item()) * len(batch_y)
            seen += len(batch_y)
        train_loss = running_loss / max(1, seen)

        model.eval()
        val_logits_list: list[np.ndarray] = []
        val_loss_sum = 0.0
        with torch.no_grad():
            for start in range(0, len(val_x), config["batch_size"]):
                vx = torch.from_numpy(val_x[start : start + config["batch_size"]]).to(device)
                vy = torch.from_numpy(val_y[start : start + config["batch_size"]].astype(np.float32)).unsqueeze(1).to(device)
                vlogits = model(vx)
                vloss = criterion(vlogits, vy)
                val_loss_sum += float(vloss.item()) * len(vy)
                val_logits_list.append(torch.sigmoid(vlogits).cpu().numpy().ravel())
        val_loss = val_loss_sum / max(1, len(val_y))
        val_probs = np.concatenate(val_logits_list)
        if not (math.isfinite(train_loss) and math.isfinite(val_loss)):
            raise TrainingError("Non-finite training or validation loss encountered.")
        val_pr_auc = float(average_precision_score(val_y, val_probs))
        row_metrics = {
            "train_loss": round(train_loss, 5),
            "validation_loss": round(val_loss, 5),
            "validation_pr_auc": round(val_pr_auc, 5),
        }
        history.append({"epoch": epoch, **row_metrics})
        tracking.send(metrics=row_metrics, step=epoch - 1)
        log(f"Epoch {epoch}/{config['max_epochs']}: " + json.dumps(row_metrics, allow_nan=False))

        if val_pr_auc > best_val_pr_auc:
            best_val_pr_auc = val_pr_auc
            best_epoch = epoch
            epochs_without_improvement = 0
            best_state_dict = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
        else:
            epochs_without_improvement += 1
            if epochs_without_improvement >= config["early_stopping_patience"]:
                log(f"Early stopping at epoch {epoch} (best_epoch={best_epoch}).")
                break

    elapsed_seconds = round(time.time() - start_time, 2)
    model = model.cpu()
    model.load_state_dict(best_state_dict)
    model.eval()

    cpu = torch.device("cpu")
    temperature = None
    calibration_report = None
    if calibration_df is None:
        val_probs = _predict_probs(model, val_x, config["batch_size"], cpu)
        test_probs = _predict_probs(model, test_x, config["batch_size"], cpu)
    else:
        calibration_x = np.asarray(preprocessor.transform(calibration_df[feature_order]), dtype=np.float32)
        logits = _predict_scores(model, calibration_x, config["batch_size"], cpu, raw=True)
        temperature = fit_temperature(logits, calibration_df[label_col].to_numpy())
        val_logits = _predict_scores(model, val_x, config["batch_size"], cpu, raw=True).astype(np.float64)
        test_logits = _predict_scores(model, test_x, config["batch_size"], cpu, raw=True).astype(np.float64)
        val_probs = expit(val_logits / temperature)
        test_probs = expit(test_logits / temperature)
        calibration_report = reliability_report(output_dir, test_y, expit(test_logits), test_probs)
        calibration_report["calibration_rows"] = len(calibration_df)

    f1_threshold, _ = find_f1_threshold(val_y, val_probs)
    fpr_threshold, _ = find_fpr_threshold(val_y, val_probs, target_fpr=config["target_fpr"])
    best_threshold = f1_threshold
    if config["threshold_strategy"] == "fpr_5pct":
        if fpr_threshold is None:
            raise TrainingError(f"No finite ROC threshold satisfies target_fpr={config['target_fpr']} on validation data.")
        best_threshold = fpr_threshold
    elif fpr_threshold is None:
        log(f"No finite ROC threshold satisfies target_fpr={config['target_fpr']} on validation data.")

    val_metrics = compute_metrics(val_y, val_probs, best_threshold, target_fpr=config["target_fpr"])
    test_metrics = compute_metrics(test_y, test_probs, best_threshold, target_fpr=config["target_fpr"])
    ages = pd.to_numeric(test_df["customer_age"], errors="coerce").fillna(-1).to_numpy()
    fairness = compute_age_fairness(test_y, test_probs, ages, best_threshold)

    flat_metrics: dict[str, float] = {
        "accuracy": test_metrics["accuracy"],
        "roc_auc": test_metrics["roc_auc"],
        "pr_auc": test_metrics["pr_auc"],
        "f1": test_metrics["f1"],
        "precision": test_metrics["precision"],
        "recall": test_metrics["recall"],
        "fpr": test_metrics["fpr"],
        "brier_score": test_metrics["brier_score"],
        "recall_at_5pct_fpr": test_metrics["recall_at_5pct_fpr"],
        "best_threshold": best_threshold,
        "f1_threshold": f1_threshold,
        "validation_fpr": val_metrics["fpr"],
        "validation_pr_auc": val_metrics["pr_auc"],
    }
    if fpr_threshold is not None:
        flat_metrics["fpr_5pct_threshold"] = fpr_threshold
    if fairness["fpr_ratio_age_50"] is not None:
        flat_metrics["fpr_ratio_age_50"] = fairness["fpr_ratio_age_50"]

    params.update({
        "best_epoch": best_epoch,
        "best_threshold": best_threshold,
        "elapsed_seconds": elapsed_seconds,
    })
    tracking.send(
        params={"best_epoch": best_epoch, "best_threshold": best_threshold, "elapsed_seconds": elapsed_seconds},
        metrics=flat_metrics,
        step=best_epoch,
    )

    sample_count = min(16, len(test_df))
    skops_path = output_dir / "preprocessor.skops"
    skops_dump(preprocessor, skops_path)
    verify_skops_parity(skops_path, test_df[feature_order].iloc[:sample_count], test_x[:sample_count])

    model_path = model_dir / "model.pt"
    torch.save(model, model_path)
    verify_pytorch_parity(model_path, model, test_x[:sample_count])

    transformed_names = [*numeric_cols, *categorical_cols]
    importance_map = extract_feature_importance(model, transformed_names)

    mapping = {str(i): name for i, name in enumerate(CLASSES)}
    write_json(output_dir / "label_mapping.json", mapping)
    if calibration_report is not None:
        calibration_report["version"] = export_calibration(
            output_dir, model_path, mapping, {"temperature": temperature, "decision_threshold": best_threshold}
        )
    schema_properties = {
        **{name: {"type": ["number", "null"]} for name in numeric_cols},
        **{
            name: {
                "type": ["string", "null"],
                "x-mlops-category-null-tokens": list(CATEGORY_NULL_TOKENS),
            }
            for name in categorical_cols
        },
    }
    write_json(
        output_dir / "input_schema.json",
        {
            "$schema": "https://json-schema.org/draft/2020-12/schema",
            "type": "object",
            "properties": {name: schema_properties[name] for name in feature_order},
            "required": feature_order,
            "additionalProperties": False,
            "x-feature-order": feature_order,
        },
    )
    write_json(output_dir / "metrics.json", flat_metrics)
    write_json(output_dir / "params.json", params)
    write_json(output_dir / "feature_importance.json", {"feature_importance": importance_map})

    test_preds = (test_probs >= best_threshold).astype(int)
    cm = confusion_matrix(test_y, test_preds, labels=[0, 1]).tolist()
    report = {
        "kind": "feature_importance",
        "source": "mlp_input_layer_l2_norm",
        "feature_count": len(feature_order),
        "items": [{"name": name, "value": value} for name, value in importance_map.items()],
        "best_threshold": best_threshold,
        "threshold_strategy": config["threshold_strategy"],
        "threshold_candidates": {
            "f1": f1_threshold,
            "fpr_5pct": fpr_threshold,
        },
        "validation_metrics": val_metrics,
        "test_metrics": test_metrics,
        "confusion_matrix": {"labels": list(CLASSES), "matrix": cm},
        "fairness_age_50": fairness,
        "data_cleaning": stats,
        "splits": {
            name: {
                **({"months": config[f"{name}_months"]} if not prepared else {}),
                "rows": len(part),
                "class_counts": {CLASSES[i]: int((part[label_col] == i).sum()) for i in (0, 1)},
            }
            for name, part in parts.items()
        },
        "learning_curves": history,
        "tracking_warning": tracking.warning,
    }
    if calibration_report is not None:
        report["calibration"] = calibration_report
    if inputs is not None:
        report["training_mode"] = "retrain" if "retrain" in inputs else "initial"
        report["input_partitions"] = inputs
    write_json(output_dir / "model_insights.json", report)
    write_json(output_dir / "training_report.json", report)
    log("Training complete: " + json.dumps(flat_metrics, allow_nan=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        if isinstance(error, (ValueError, TypeError, FileNotFoundError, TrainingError)):
            log(f"ERROR: {error}")
        else:
            log(f"ERROR: training failed ({type(error).__name__}). Check dependencies, CUDA and available resources.")
        sys.exit(1)

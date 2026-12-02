import json
import math
import os
import pickle
from pathlib import Path
from typing import Any

MODEL_ARTIFACT_DIR = Path("/app/model_artifact")


def model_artifact_dir() -> Path:
    source = MODEL_ARTIFACT_DIR / "source"
    return source if source.is_dir() else MODEL_ARTIFACT_DIR


def resolve_mlflow_model_dir(source_dir: Path) -> Path:
    root_mlmodel = source_dir / "MLmodel"
    if root_mlmodel.exists():
        return source_dir

    candidates = list(source_dir.rglob("MLmodel"))
    if not candidates:
        raise FileNotFoundError("MLmodel file was not found in the model artifact.")
    return candidates[0].parent


def load_label_mapping(source_dir: Path, mlflow_model_dir: Path) -> dict | None:
    """Find a mapping by filename before parsing unrelated MLflow JSON files."""
    candidates: list[Path] = []
    seen: set[Path] = set()
    for root, recursive in ((mlflow_model_dir, False), (source_dir, True)):
        if not root.exists():
            continue
        files = root.rglob("*") if recursive else root.iterdir()
        for path in sorted(files):
            if path in seen or not path.is_file() or path.suffix.lower() not in {".json", ".pkl"}:
                continue
            if not any(part in path.name.lower() for part in ("mapping", "label", "dictionary")):
                continue
            seen.add(path)
            candidates.append(path)

    for path in candidates:
        try:
            with path.open("rb" if path.suffix.lower() == ".pkl" else "r", encoding=None if path.suffix.lower() == ".pkl" else "utf-8") as handle:
                mapping = pickle.load(handle) if path.suffix.lower() == ".pkl" else json.load(handle)
            if isinstance(mapping, list):
                mapping = dict(enumerate(mapping))
            if isinstance(mapping, dict) and mapping:
                return mapping
        except (
            OSError,
            ValueError,
            TypeError,
            EOFError,
            ImportError,
            AttributeError,
            pickle.UnpicklingError,
        ):
            continue
    return None


def _parse_threshold_value(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    numeric = float(value)
    if math.isfinite(numeric) and 0.0 <= numeric <= 1.0:
        return numeric
    return None


def _extract_threshold(payload: Any) -> float | None:
    if not isinstance(payload, dict):
        return None
    validation = payload.get("validation_metrics")
    sources = (payload, validation) if isinstance(validation, dict) else (payload,)
    for source in sources:
        for key in ("decision_threshold", "best_threshold", "threshold"):
            threshold = _parse_threshold_value(source.get(key))
            if threshold is not None:
                return threshold
    return None


def load_env_decision_threshold() -> float | None:
    raw = os.environ.get("DECISION_THRESHOLD") or os.environ.get("MODEL_THRESHOLD")
    if not raw:
        return None
    try:
        return _parse_threshold_value(float(raw))
    except ValueError:
        return None


def load_decision_threshold(source_dir: Path, mlflow_model_dir: Path) -> float | None:
    env_threshold = load_env_decision_threshold()
    if env_threshold is not None:
        return env_threshold

    candidates: list[Path] = []
    seen: set[Path] = set()
    target_names = {"metrics.json", "training_report.json", "threshold.json"}
    for root, recursive in ((mlflow_model_dir, False), (source_dir, True)):
        if not root.exists():
            continue
        files = root.rglob("*") if recursive else root.iterdir()
        for path in sorted(files):
            if path in seen or not path.is_file() or path.name.lower() not in target_names:
                continue
            seen.add(path)
            candidates.append(path)

    for path in candidates:
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError, TypeError):
            continue
        threshold = _extract_threshold(payload)
        if threshold is not None:
            return threshold
    return None

import json
import os
import pickle
from pathlib import Path
from typing import Any

import mlflow.pyfunc
from fastapi import HTTPException
from src.logging_utils import Summary, get_logger, log_event

logger = get_logger(__name__)
load_summary = Summary(logger, "model_load_summary")

MODEL_ARTIFACT_DIR = Path("/app/model_artifact")
MODEL_CACHE: dict[str, dict[str, Any]] = {}


def _apply_sklearn_compatibility_shims() -> None:
    """Ensure older scikit-learn artifacts (<= 1.6.1) can be unpickled in >= 1.7.0."""
    try:
        import sklearn.compose._column_transformer as _ct

        if not hasattr(_ct, "_RemainderColsList"):
            class _RemainderColsList(list):
                pass

            _ct._RemainderColsList = _RemainderColsList
    except Exception:
        pass


def _is_double_column(input_spec: Any) -> bool:
    data_type = getattr(input_spec, "type", None)
    return getattr(data_type, "name", data_type) == "double"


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
            with path.open("rb" if path.suffix.lower() == ".pkl" else "r") as handle:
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
            log_event(logger, "WARNING", "label_mapping_load_failed", "Label mapping could not be loaded")
    return None


def load_packaged_model(model_version_id: str, version_marker: str = "latest") -> dict[str, Any]:
    cached = MODEL_CACHE.get(model_version_id)
    if cached and cached.get("version_marker") == version_marker:
        return cached

    try:
        _apply_sklearn_compatibility_shims()
        source_dir = model_artifact_dir()
        mlflow_model_dir = resolve_mlflow_model_dir(source_dir)
        calibrated = os.getenv("MLOPS_HAS_CALIBRATION") == "1"
        if calibrated:
            from mlflow.models import Model
            from mlflow.sklearn import load_model as load_sklearn_model

            signature = Model.load(str(mlflow_model_dir / "MLmodel")).signature
            model = load_sklearn_model(str(mlflow_model_dir))
        else:
            model = mlflow.pyfunc.load_model(str(mlflow_model_dir))
            signature = model.metadata.signature
        expected_features = [inp.name for inp in signature.inputs] if signature and signature.inputs else None
        float64_features = (
            [inp.name for inp in signature.inputs if _is_double_column(inp)] if signature and signature.inputs else []
        )

        input_rules = None
        if os.getenv("MLOPS_HAS_INPUT_RULES") == "1":
            from mlops_input_rules import read_rules

            input_rules = read_rules(mlflow_model_dir / "input_schema.json")
        calibration = None
        if calibrated:
            from mlops_calibration import check_binary_estimator, read_calibration, read_class_mapping

            calibration = read_calibration(mlflow_model_dir / "calibration.json", "sklearn")
            label_mapping = read_class_mapping(mlflow_model_dir / "label_mapping.json")
            check_binary_estimator(model, calibration)
            if not expected_features and getattr(model, "feature_names_in_", None) is not None:
                expected_features = list(model.feature_names_in_)
        else:
            label_mapping = load_label_mapping(source_dir, mlflow_model_dir)
        transformer = None
        if os.getenv("MLOPS_HAS_TRANSFORMER") == "1":
            from mlops_transformer import load_baked_transformer

            transformer = load_baked_transformer()

    except Exception as exc:
        load_summary.failure("load", "Model artifact load failed", error_type=type(exc).__name__)
        raise HTTPException(status_code=503, detail=f"Unable to load model artifact: {exc}")

    try:
        raw_model = None
        if hasattr(model, "unwrap_python_model"):
            try:
                raw_model = model.unwrap_python_model()
            except Exception:
                pass
        if not raw_model and hasattr(model, "_model_impl"):
            raw_model = getattr(model._model_impl, "xgb_model", None)

        if raw_model and type(raw_model).__name__ == "XGBClassifier":
            if not hasattr(raw_model, "n_classes_"):
                if label_mapping:
                    raw_model.n_classes_ = len(label_mapping)
                else:
                    raw_model.n_classes_ = len(getattr(raw_model, "classes_", [0, 1]))

        if not expected_features and raw_model:
            if hasattr(raw_model, "feature_names_in_") and getattr(raw_model, "feature_names_in_", None) is not None:
                expected_features = list(raw_model.feature_names_in_)
            elif hasattr(raw_model, "get_booster"):
                expected_features = raw_model.get_booster().feature_names
            elif hasattr(raw_model, "feature_names"):
                expected_features = raw_model.feature_names
    except Exception as e:
        log_event(
            logger,
            "WARNING",
            "model_metadata_resolution_failed",
            "Model compatibility metadata could not be resolved",
            error_type=type(e).__name__,
        )

    MODEL_CACHE[model_version_id] = {
        "model": model,
        "input_rules": input_rules,
        "calibration": calibration,
        "expected_features": expected_features,
        "float64_features": float64_features,
        "label_mapping": label_mapping,
        "transformer": transformer,
        "version_marker": version_marker,
    }
    load_summary.recovery("load")
    log_event(logger, "INFO", "model_loaded", "Model artifact loaded")
    return MODEL_CACHE[model_version_id]

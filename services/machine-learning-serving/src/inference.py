"""Framework-independent tabular inference operations."""

import math
from numbers import Real
from typing import Any

import numpy as np
import pandas as pd


def _map_label(value: Any, label_mapping: dict | None) -> Any:
    if label_mapping is None:
        return value
    string_value = str(value)
    if value in label_mapping:
        return label_mapping[value]
    if string_value in label_mapping:
        return label_mapping[string_value]
    if type(value) in (int, float) and int(value) in label_mapping:
        return label_mapping[int(value)]
    return value


def _prediction_confidence(model: Any, frame: pd.DataFrame) -> float | None:
    try:
        raw_model = getattr(model, "_model_impl", None)
        if not raw_model and hasattr(model, "unwrap_python_model"):
            raw_model = model.unwrap_python_model()
        if not hasattr(raw_model, "predict_proba"):
            return None
        probabilities = raw_model.predict_proba(frame)
        if hasattr(probabilities, "tolist"):
            probabilities = probabilities.tolist()
        if isinstance(probabilities, list) and probabilities:
            return round(max(probabilities[0]) * 100, 2)
    except Exception:
        return None
    return None


def _prepare_frame(loaded_model: dict[str, Any], features: dict[str, Any]) -> pd.DataFrame:
    transformer = loaded_model.get("transformer")
    if transformer is not None:
        return transformer.transform(
            pd.DataFrame([features]),
            feature_names=loaded_model.get("expected_features"),
            float64_features=loaded_model.get("float64_features", ()),
        )
    return _feature_frame(loaded_model, features)


def run_calibrated_inference(loaded_model: dict[str, Any], features: dict[str, Any]):
    from mlops_calibration import calibrated_prediction, positive_probability_logit

    frame = _prepare_frame(loaded_model, features)
    model, calibration = loaded_model["model"], loaded_model["calibration"]
    if calibration.get("score_source") == "predict_proba_logit":
        probabilities = np.asarray(model.predict_proba(frame))
        if probabilities.shape != (1, 2):
            raise RuntimeError("Platt scaling requires one row of binary probabilities.")
        score = positive_probability_logit(float(probabilities[0, 1]))
    else:
        scores = np.asarray(model.decision_function(frame))
        if scores.shape != (1,):
            raise RuntimeError("Platt scaling requires exactly one binary decision score.")
        score = float(scores[0])
    return calibrated_prediction(score, calibration, loaded_model["label_mapping"])


def run_inference(loaded_model: dict[str, Any], features: dict[str, Any]) -> tuple[Any, float | None]:
    frame = _prepare_frame(loaded_model, features)
    model = loaded_model["model"]
    prediction = model.predict(frame)
    if isinstance(prediction, (np.ndarray, pd.Series)):
        result = prediction.tolist()
    else:
        result = prediction if isinstance(prediction, list) else [prediction]

    value = result[0] if result else result
    while isinstance(value, list) and value:
        value = value[0]
    value = _map_label(value, loaded_model.get("label_mapping"))
    return value, _prediction_confidence(model, frame)


def _feature_frame(loaded_model: dict[str, Any], features: dict[str, Any]) -> pd.DataFrame:
    expected_features = loaded_model.get("expected_features")
    if expected_features:
        missing = set(expected_features) - set(features)
        if missing:
            raise KeyError(tuple(sorted(missing)))

    # JSON integer tokens can represent a double-valued feature (for example,
    # 53.0 becomes 53 in JavaScript). Normalize only columns explicitly typed
    # as double in the MLflow signature before pandas infers int64.
    normalized = dict(features)
    for name in loaded_model.get("float64_features", ()):
        value = normalized[name]
        rule = (loaded_model.get("input_rules") or {}).get(name)
        if value is None and rule and rule.get("nullable"):
            normalized[name] = np.nan
            continue
        if isinstance(value, bool) or not isinstance(value, Real):
            raise ValueError(f"Feature {name!r} must be a finite number.")
        try:
            number = float(value)
        except OverflowError as exc:
            raise ValueError(f"Feature {name!r} must be a finite number.") from exc
        if not math.isfinite(number):
            raise ValueError(f"Feature {name!r} must be a finite number.")
        normalized[name] = number

    frame = pd.DataFrame([normalized])
    if expected_features:
        frame = frame[expected_features]
    return frame

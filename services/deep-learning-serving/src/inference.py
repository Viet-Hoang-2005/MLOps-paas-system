"""Framework-independent deep-learning input and output normalization."""

import math
from numbers import Real
from typing import Any

import pandas as pd


def input_frame(payload: Any) -> tuple[pd.DataFrame, str]:
    features = payload.get("features", payload) if isinstance(payload, dict) else payload
    model_version_id = payload.get("model_version_id") if isinstance(payload, dict) else None
    if isinstance(features, dict):
        if all(isinstance(value, (list, tuple, pd.Series)) for value in features.values()):
            frame = pd.DataFrame(features)
        else:
            frame = pd.DataFrame([features])
    elif isinstance(features, list):
        frame = pd.DataFrame(features)
    elif isinstance(features, pd.DataFrame):
        frame = features
    else:
        frame = pd.DataFrame(features)
    return frame, str(model_version_id or "unknown")


def _map_label(value: Any, label_mapping: dict | None) -> Any:
    if label_mapping is None:
        return value
    string_value = str(value)
    if value in label_mapping:
        return label_mapping[value]
    if string_value in label_mapping:
        return label_mapping[string_value]
    if isinstance(value, Real) and not isinstance(value, bool) and int(value) in label_mapping:
        return label_mapping[int(value)]
    return value


def _sigmoid(value: float) -> float:
    if value >= 0:
        return 1.0 / (1.0 + math.exp(-value))
    exp_val = math.exp(value)
    return exp_val / (1.0 + exp_val)


def _softmax(values: list[float]) -> list[float]:
    peak = max(values)
    exps = [math.exp(v - peak) for v in values]
    total = sum(exps)
    return [item / total for item in exps]


def _outputs_probabilities(model: Any) -> bool:
    impl = getattr(model, "_model_impl", None)
    if impl is None:
        return False
    pytorch_model = getattr(impl, "pytorch_model", None)
    if pytorch_model is not None:
        try:
            import torch.nn as nn

            if isinstance(pytorch_model, nn.Module):
                children = list(pytorch_model.children())
                last = children[-1] if children else pytorch_model
                return isinstance(last, (nn.Sigmoid, nn.Softmax))
        except ImportError:
            pass
    keras_model = getattr(impl, "keras_model", None)
    layers = getattr(keras_model, "layers", None) if keras_model is not None else None
    if isinstance(layers, (list, tuple)) and layers:
        last_layer = layers[-1]
        activation = getattr(last_layer, "activation", None)
        if getattr(activation, "__name__", None) in {"sigmoid", "softmax"}:
            return True
    return False


def _is_numeric(value: Any) -> bool:
    return isinstance(value, Real) and not isinstance(value, bool)


def _to_rows(predictions: Any) -> list[Any]:
    if isinstance(predictions, pd.DataFrame):
        return predictions.to_numpy().tolist()
    if hasattr(predictions, "tolist"):
        return predictions.tolist()
    return list(predictions)


def _postprocess_predictions(
    model: Any,
    predictions: Any,
    label_mapping: dict | None,
    decision_threshold: float | None,
) -> tuple[Any, float | None]:
    rows = _to_rows(predictions)
    if label_mapping is None and decision_threshold is None:
        prediction = rows[0] if isinstance(rows, list) and len(rows) == 1 else rows
        return prediction, None

    already_probs = _outputs_probabilities(model)
    threshold = 0.5 if decision_threshold is None else decision_threshold
    mapped_rows: list[Any] = []
    confidences: list[float | None] = []

    for item in rows:
        scalar = item[0] if isinstance(item, list) and len(item) == 1 else item
        if _is_numeric(scalar):
            if decision_threshold is not None or isinstance(scalar, float):
                prob = float(scalar) if already_probs else _sigmoid(float(scalar))
                class_idx = 1 if prob >= threshold else 0
                pred_prob = prob if class_idx == 1 else (1.0 - prob)
                mapped_rows.append(_map_label(class_idx, label_mapping))
                confidences.append(round(pred_prob * 100, 2))
            else:
                mapped_rows.append(_map_label(scalar, label_mapping))
                confidences.append(None)
        elif isinstance(item, list) and len(item) > 1 and all(_is_numeric(v) for v in item):
            probs = [float(v) for v in item] if already_probs else _softmax([float(v) for v in item])
            class_idx = max(range(len(probs)), key=probs.__getitem__)
            mapped_rows.append(_map_label(class_idx, label_mapping))
            confidences.append(round(probs[class_idx] * 100, 2))
        else:
            mapped_rows.append(_map_label(scalar, label_mapping))
            confidences.append(None)

    prediction = mapped_rows[0] if len(mapped_rows) == 1 else mapped_rows
    confidence = confidences[0] if confidences else None
    return prediction, confidence


def run_inference(
    model: Any,
    payload: Any,
    transformer: Any = None,
    *,
    label_mapping: dict | None = None,
    decision_threshold: float | None = None,
) -> tuple[Any, str, float | None]:
    frame, model_version_id = input_frame(payload)
    if transformer is not None:
        frame = transformer.transform(frame, tensor=True)
    predictions = model.predict(frame)
    prediction, confidence = _postprocess_predictions(
        model,
        predictions,
        label_mapping,
        decision_threshold,
    )
    return prediction, model_version_id, confidence


def run_calibrated_inference(model, payload, transformer, calibration, mapping):
    from mlops_calibration import calibrated_prediction

    frame, version_id = input_frame(payload)
    if len(frame) != 1:
        raise ValueError("Calibrated prediction requires exactly one input row.")
    if transformer is not None:
        frame = transformer.transform(frame, tensor=True)
    prediction_rows = _to_rows(model.predict(frame))
    if len(prediction_rows) != 1:
        raise RuntimeError("Binary PyTorch calibration requires exactly one output row.")
    score = prediction_rows[0]
    if isinstance(score, list) and len(score) == 1:
        score = score[0]
    prediction, confidence, metadata = calibrated_prediction(score, calibration, mapping)
    return prediction, version_id, confidence, metadata

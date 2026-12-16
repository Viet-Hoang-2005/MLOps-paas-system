"""Calibration contract shared by the packager and serving images."""

import hashlib
import json
import math
import re
from pathlib import Path

MAX_BYTES = 16 * 1024
PROBABILITY_EPSILON = 1e-12


def _unique_keys(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate calibration or label mapping key.")
        result[key] = value
    return result


def _number(value):
    try:
        return type(value) in (int, float) and math.isfinite(value)
    except OverflowError:
        return False


def read_calibration(path: Path, flavor: str) -> dict:
    with path.open("rb") as stream:
        raw = stream.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("calibration.json exceeds 16 KiB.")
    value = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_keys)
    common = {"calibration_version", "decision_threshold"}
    if flavor == "pytorch":
        parameters = {"temperature"}
    elif flavor == "sklearn":
        parameters = {"slope", "intercept"}
        if isinstance(value, dict) and "score_source" in value:
            if value["score_source"] not in ("decision_function", "predict_proba_logit"):
                raise ValueError("Invalid scikit-learn calibration score source.")
            common.add("score_source")
    else:
        raise ValueError("Calibration v1 requires a binary PyTorch or scikit-learn model.")
    if not isinstance(value, dict) or set(value) != common | parameters:
        raise ValueError("Calibration parameters do not match the model flavor.")
    version = value["calibration_version"]
    if not isinstance(version, str) or not re.fullmatch(r"v1-[0-9a-f]{64}", version):
        raise ValueError("Invalid calibration_version.")
    if not all(_number(value[key]) for key in parameters | {"decision_threshold"}):
        raise ValueError("Calibration parameters must be finite numbers.")
    if not 0 <= value["decision_threshold"] <= 1:
        raise ValueError("Calibrated decision_threshold must be between 0 and 1.")
    positive_key = "temperature" if flavor == "pytorch" else "slope"
    if value[positive_key] <= 0:
        raise ValueError(f"Calibration {positive_key} must be positive.")
    return value


def read_class_mapping(path: Path) -> dict[str, str]:
    with path.open("rb") as stream:
        raw = stream.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("Binary label mapping exceeds 16 KiB.")
    mapping = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique_keys)
    if (
        not isinstance(mapping, dict)
        or set(mapping) != {"0", "1"}
        or any(not isinstance(label, str) or not label.strip() or "\x00" in label for label in mapping.values())
        or mapping["0"] == mapping["1"]
    ):
        raise ValueError("Calibration requires distinct string labels for classes 0 and 1.")
    return mapping


def check_calibration_version(model_path: Path, mapping: dict, calibration: dict) -> None:
    with model_path.open("rb") as stream:
        model_digest = hashlib.file_digest(stream, "sha256").hexdigest()
    parameters = {key: value for key, value in calibration.items() if key != "calibration_version"}
    identity = json.dumps(
        {"model_sha256": model_digest, "class_mapping": mapping, "parameters": parameters},
        sort_keys=True, separators=(",", ":"), allow_nan=False,
    ).encode("utf-8")
    if calibration["calibration_version"] != f"v1-{hashlib.sha256(identity).hexdigest()}":
        raise ValueError("Calibration version does not match this model, label mapping and parameters.")


def check_binary_estimator(estimator, calibration=None):
    classes = getattr(estimator, "classes_", None)
    source = (calibration or {}).get("score_source", "decision_function")
    method = "predict_proba" if source == "predict_proba_logit" else "decision_function"
    if classes is None or classes.tolist() != [0, 1] or not callable(getattr(estimator, method, None)):
        raise ValueError(f"Platt scaling requires a binary {method} with classes [0, 1].")


def positive_probability_logit(probability):
    if not _number(probability) or not 0 <= probability <= 1:
        raise RuntimeError("predict_proba must return a finite probability between 0 and 1.")
    clipped = min(max(probability, PROBABILITY_EPSILON), 1 - PROBABILITY_EPSILON)
    return math.log(clipped) - math.log1p(-clipped)


def check_pytorch_logit_model(model):
    """Ensure a PyTorch module calibrated with temperature scaling emits 1 raw logit."""
    try:
        import torch.nn as nn
    except ImportError:
        return
    if not isinstance(model, nn.Module):
        return
    last = model
    while hasattr(last, "children"):
        children = list(last.children())
        if not children:
            break
        last = children[-1]
    if isinstance(last, (nn.Sigmoid, nn.Softmax, nn.LogSoftmax)):
        raise ValueError("Temperature scaling requires raw PyTorch logits without a final Sigmoid or Softmax layer.")
    out_features = getattr(last, "out_features", None)
    if out_features is not None and out_features != 1:
        raise ValueError("Temperature scaling requires a binary PyTorch model with 1 output logit.")


def calibrated_prediction(score, calibration, mapping):
    if not _number(score):
        raise RuntimeError("The calibrated model must return one finite raw score.")
    if "temperature" in calibration:
        logit = score / calibration["temperature"]
    else:
        logit = calibration["slope"] * score + calibration["intercept"]
    if math.isnan(logit):
        raise RuntimeError("Calibrated logit is undefined.")
    if logit >= 0:
        probability = 1 / (1 + math.exp(-logit))
    else:
        exp_logit = math.exp(logit)
        probability = exp_logit / (1 + exp_logit)
    threshold = calibration["decision_threshold"]
    positive = probability >= threshold
    confidence = round(100 * (probability if positive else 1 - probability), 2)
    metadata = {
        "positive_class_probability": probability,
        "decision_threshold": threshold,
        "calibration_version": calibration["calibration_version"],
        "class_mapping": mapping,
    }
    return mapping["1" if positive else "0"], confidence, metadata

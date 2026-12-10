"""Framework-independent interpretation of serving-worker responses."""

from typing import Any

from src.routing import serving_engine_for_flavor


def sanitize_prediction(val: Any) -> Any:
    """Normalize NumPy scalars/arrays and tensors to native Python primitives."""
    if hasattr(val, "tolist"):
        return val.tolist()
    if hasattr(val, "item"):
        return val.item()
    if isinstance(val, dict):
        return {k: sanitize_prediction(v) for k, v in val.items()}
    if isinstance(val, (list, tuple)):
        return [sanitize_prediction(v) for v in val]
    return val


def parse_worker_prediction(
    data: Any,
    model_flavor: Any,
) -> tuple[Any, float | None, str]:
    if isinstance(data, dict):
        pred = data.get("prediction")
        conf = data.get("confidence")
        engine = data.get("engine", serving_engine_for_flavor(model_flavor))
    elif isinstance(data, list):
        pred, conf, engine = data, None, "deep-learning-serving"
    else:
        pred, conf, engine = data, None, serving_engine_for_flavor(model_flavor)

    pred = sanitize_prediction(pred)

    if hasattr(conf, "item"):
        conf = conf.item()
    if conf is not None:
        try:
            conf = float(conf)
        except (ValueError, TypeError):
            conf = None

    return pred, conf, engine


def prediction_metadata(data: Any) -> dict[str, Any]:
    """Normalize the optional binary calibration contract from a serving worker."""
    fallback = {
        "positive_class_probability": None,
        "decision_threshold": None,
        "calibration_version": None,
        "class_mapping": {},
    }
    if not isinstance(data, dict):
        return fallback
    probability = data.get("positive_class_probability")
    threshold = data.get("decision_threshold")
    version = data.get("calibration_version")
    mapping = data.get("class_mapping")
    if not (
        all(type(value) in (float, int) and 0 <= value <= 1 for value in (probability, threshold))
        and isinstance(version, str) and 0 < len(version) <= 80
        and isinstance(mapping, dict) and set(mapping) == {"0", "1"}
        and all(isinstance(label, str) and label.strip() for label in mapping.values())
        and mapping["0"] != mapping["1"]
    ):
        return fallback
    return {key: data[key] for key in fallback}

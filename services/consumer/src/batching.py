"""Pure batch transformations for persisted inference events."""

import uuid

import pandas as pd
from src.models import KafkaRecord

PREDICTION_RECORD_COLUMNS = (
    "public_id",
    "project_id",
    "model_version_id",
    "observed_at",
    "features",
    "prediction",
    "confidence",
    "positive_class_probability",
    "decision_threshold",
    "calibration_version",
    "class_mapping",
    "latency_ms",
    "request_id",
)


def _is_valid_uuid(val) -> bool:
    if not val:
        return False
    try:
        uuid.UUID(str(val))
        return True
    except (ValueError, TypeError, AttributeError):
        return False


def is_production_sample(payload: dict) -> bool:
    """Return whether an inference event can enter the CT candidate dataset."""
    if not isinstance(payload, dict):
        return False
    event_id = payload.get("prediction_id") or payload.get("id")
    status_code = payload.get("status_code", 200)
    try:
        successful = 200 <= int(status_code) < 300
    except (TypeError, ValueError):
        successful = False
    return bool(
        event_id
        and _is_valid_uuid(event_id)
        and _is_valid_uuid(payload.get("project_id"))
        and _is_valid_uuid(payload.get("model_version_id"))
        and isinstance(payload.get("features"), dict)
        and successful
    )


def _probability(value):
    return float(value) if type(value) in (int, float) and 0 <= value <= 1 else None


def _calibration_version(value):
    return value if isinstance(value, str) and 0 < len(value) <= 80 and "\x00" not in value else ""


def _class_mapping(value):
    if (
        isinstance(value, dict)
        and set(value) == {"0", "1"}
        and all(isinstance(label, str) and label.strip() and "\x00" not in label for label in value.values())
        and value["0"] != value["1"]
    ):
        return value
    return {}


def build_prediction_records_dataframe(records: list[KafkaRecord]) -> pd.DataFrame:
    """Build replay-safe predictions from successful events without storing raw payloads."""
    rows = []
    for record in records:
        payload = record.payload
        if not is_production_sample(payload):
            continue
        event_id = str(payload.get("prediction_id") or payload["id"])
        rows.append(
            {
                "public_id": event_id,
                "project_id": payload.get("project_id"),
                "model_version_id": payload.get("model_version_id"),
                "observed_at": payload.get("observed_at") or payload.get("timestamp"),
                "features": payload.get("features"),
                "prediction": payload.get("prediction"),
                "confidence": payload.get("confidence"),
                "positive_class_probability": _probability(payload.get("positive_class_probability")),
                "decision_threshold": _probability(payload.get("decision_threshold")),
                "calibration_version": _calibration_version(payload.get("calibration_version")),
                "class_mapping": _class_mapping(payload.get("class_mapping")),
                "latency_ms": payload.get("latency_ms"),
                "request_id": payload.get("request_id"),
            }
        )
    frame = pd.DataFrame(rows, columns=PREDICTION_RECORD_COLUMNS)
    for column in ("observed_at",):
        if column in frame.columns:
            frame[column] = pd.to_datetime(frame[column], utc=True, errors="coerce", format="mixed")
    return frame


def build_automatic_drift_signals(
    records: list[KafkaRecord],
) -> list[dict[str, str]]:
    if not records:
        return []
    first, last = records[0], records[-1]
    model_version_ids = {
        str(record.payload["model_version_id"])
        for record in records
        if is_production_sample(record.payload) and record.payload.get("model_version_id")
    }
    batch_key = f"{first.topic}:{first.partition}:{first.offset}:{last.offset}"
    return [
        {
            "model_version_id": model_version_id,
            "idempotency_key": f"automatic-drift:{batch_key}:{model_version_id}",
        }
        for model_version_id in sorted(model_version_ids)
    ]

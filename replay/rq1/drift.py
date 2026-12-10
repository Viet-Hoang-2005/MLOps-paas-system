"""Run the same Evidently report as CT over a local replay window."""

import importlib.util
from functools import cache
from importlib.metadata import version
from pathlib import Path

import pandas as pd


@cache
def report_module():
    source = Path(__file__).resolve().parents[2] / "services/evidently/src/analysis.py"
    spec = importlib.util.spec_from_file_location("rq1_evidently_analysis", source)
    if spec is None or spec.loader is None:
        raise RuntimeError("The Evidently report module is unavailable.")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def run_drift(reference, current, schema, config):
    installed = version("evidently")
    if installed != config["evidently_version"]:
        raise ValueError(
            f"Expected Evidently {config['evidently_version']}, found {installed}."
        )
    if len(current) < config["drift_min_samples"]:
        return {"status": "skipped", "reason": "insufficient_samples"}
    from evidently import DataDefinition

    analysis = report_module()
    features = schema["feature_order"]
    numeric = schema["numeric_features"]
    categorical = schema["categorical_features"]
    if set(numeric) | set(categorical) != set(features) or set(numeric) & set(
        categorical
    ):
        raise ValueError("Invalid CT drift feature types.")
    if set(features) - set(reference):
        raise ValueError("CT Reference is missing features.")
    common = [name for name in features if name in current]
    missing = [name for name in features if name not in current]
    columns = [*common, "prediction"]
    prepared = []
    for frame in (reference, current):
        data = frame[columns].copy()
        for name in common:
            if name in numeric:
                data[name] = pd.to_numeric(data[name], errors="raise").astype(float)
            else:
                data[name] = data[name].astype("string").replace("", pd.NA)
        data["prediction"] = data["prediction"].astype("string")
        prepared.append(data)
    threshold = config["drift_threshold"]
    definition = DataDefinition(
        numerical_columns=[name for name in numeric if name in common],
        categorical_columns=[name for name in categorical if name in common]
        + ["prediction"],
    )
    _, _, rows = analysis.build_report(
        *prepared, common, definition, "prediction", threshold
    )
    _, _, share, has_drift = analysis.feature_drift(
        rows, common, missing, len(features), threshold
    )
    return {
        "status": "completed",
        "has_drift": has_drift,
        "drift_score": round(share, 4),
        "prediction_drift": rows["prediction"]["drift_detected"],
        "evidently_version": installed,
    }

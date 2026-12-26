"""Tabular serving contracts at the MLflow input boundary."""

import numpy as np
import pytest
from src.inference import run_inference


class StrictDoubleModel:
    def predict(self, frame):
        assert list(frame.columns) == ["Destination Port", "label"]
        assert frame["Destination Port"].dtype == np.dtype("float64")
        assert frame.at[0, "Destination Port"] == 53.0
        assert frame.at[0, "label"] == "BENIGN"
        return np.array([0])


def test_nullable_double_reaches_imputer_as_missing():
    from src.inference import _feature_frame

    loaded = {"float64_features": ["x"], "input_rules": {"x": {"nullable": True}}}
    assert np.isnan(_feature_frame(loaded, {"x": None}).iloc[0, 0])


def test_integer_json_number_matches_double_signature():
    loaded = {
        "model": StrictDoubleModel(),
        "expected_features": ["Destination Port", "label"],
        "float64_features": ["Destination Port"],
    }
    prediction, confidence = run_inference(loaded, {"label": "BENIGN", "Destination Port": 53})
    assert prediction == 0
    assert confidence is None


@pytest.mark.parametrize("value", [True, "53", float("nan"), float("inf")])
def test_double_signature_rejects_non_numeric_or_nonfinite(value):
    loaded = {
        "model": StrictDoubleModel(),
        "expected_features": ["Destination Port", "label"],
        "float64_features": ["Destination Port"],
    }
    with pytest.raises(ValueError, match="finite number"):
        run_inference(loaded, {"label": "BENIGN", "Destination Port": value})


@pytest.fixture
def calibration_module(monkeypatch):
    import importlib.util
    import sys
    from pathlib import Path

    cal_path = Path(__file__).resolve().parents[2] / "model-packager" / "src" / "mlops_calibration.py"
    spec = importlib.util.spec_from_file_location("mlops_calibration", cal_path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    monkeypatch.setitem(sys.modules, "mlops_calibration", mod)


def test_run_calibrated_inference_platt_scaling_parity(calibration_module):
    import math

    import pandas as pd
    from sklearn.linear_model import LogisticRegression
    from src.inference import run_calibrated_inference

    x = pd.DataFrame({"a": [-2.0, -1.0, 1.0, 2.0], "b": [0.0, 0.5, -0.5, 0.0]})
    y = np.array([0, 0, 1, 1])
    estimator = LogisticRegression(class_weight="balanced", random_state=42).fit(x, y)

    slope, intercept = 0.85, -0.25
    threshold = 0.52
    version = "v1-" + "b" * 64
    mapping = {"0": "NO", "1": "<30"}
    loaded = {
        "model": estimator,
        "expected_features": ["a", "b"],
        "float64_features": ["a", "b"],
        "label_mapping": mapping,
        "calibration": {
            "slope": slope,
            "intercept": intercept,
            "decision_threshold": threshold,
            "calibration_version": version,
        },
    }

    sample = {"b": 0.25, "a": 1.5}
    prediction, confidence, metadata = run_calibrated_inference(loaded, sample)
    raw_score = float(estimator.decision_function(pd.DataFrame([sample])[["a", "b"]])[0])
    expected_prob = 1.0 / (1.0 + math.exp(-(slope * raw_score + intercept)))

    assert abs(metadata["positive_class_probability"] - expected_prob) < 1e-5
    assert metadata["decision_threshold"] == threshold
    assert metadata["calibration_version"] == version
    assert metadata["class_mapping"] == mapping
    assert prediction == ("<30" if expected_prob >= threshold else "NO")
    assert confidence == round(100 * (expected_prob if expected_prob >= threshold else 1.0 - expected_prob), 2)


def test_random_forest_applies_platt_scaling_to_clipped_positive_probability(calibration_module):
    import pandas as pd
    from sklearn.ensemble import RandomForestClassifier
    from src.inference import run_calibrated_inference

    estimator = RandomForestClassifier(n_estimators=2, bootstrap=False, random_state=42).fit(
        pd.DataFrame({"a": [0, 1, 2, 3]}), [0, 0, 1, 1],
    )
    loaded = {
        "model": estimator,
        "label_mapping": {"0": "no", "1": "yes"},
        "calibration": {
            "score_source": "predict_proba_logit",
            "slope": 0.5,
            "intercept": 0.0,
            "decision_threshold": 0.5,
            "calibration_version": "v1-" + "a" * 64,
        },
    }
    for x, label, expected in [(0, "no", 0.000000999999), (3, "yes", 0.999999000012)]:
        prediction, _, metadata = run_calibrated_inference(loaded, {"a": x})
        assert prediction == label
        assert metadata["positive_class_probability"] == pytest.approx(expected, abs=1e-10, rel=0)

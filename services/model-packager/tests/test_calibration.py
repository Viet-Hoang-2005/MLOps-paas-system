import hashlib
import json
import sys
from types import ModuleType

import pytest
from src.mlops_calibration import (
    calibrated_prediction,
    check_binary_estimator,
    check_calibration_version,
    check_pytorch_logit_model,
    read_calibration,
    read_class_mapping,
)

MAPPING = {"0": "negative", "1": "positive"}


@pytest.mark.parametrize(
    "flavor,parameters,score",
    [
        ("pytorch", {"temperature": 2.0}, 0.0),
        ("sklearn", {"slope": 2.0, "intercept": -1.0}, 0.5),
        ("sklearn", {"slope": 2.0, "intercept": -1.0, "score_source": "predict_proba_logit"}, 0.5),
    ],
)
def test_calibration_contract_at_threshold(tmp_path, flavor, parameters, score):
    model_path = tmp_path / "model"
    model_path.write_bytes(b"raw model")
    parameters = {**parameters, "decision_threshold": 0.5}
    identity = json.dumps(
        {"model_sha256": hashlib.sha256(b"raw model").hexdigest(), "class_mapping": MAPPING, "parameters": parameters},
        sort_keys=True,
        separators=(",", ":"),
    )
    version = f"v1-{hashlib.sha256(identity.encode()).hexdigest()}"
    path = tmp_path / "calibration.json"
    path.write_text(json.dumps({**parameters, "calibration_version": version}), encoding="utf-8")
    artifact = read_calibration(path, flavor)
    check_calibration_version(model_path, MAPPING, artifact)

    label, confidence, metadata = calibrated_prediction(score, artifact, MAPPING)
    assert label == "positive" and confidence == 50
    assert metadata == {
        "positive_class_probability": 0.5,
        "decision_threshold": 0.5,
        "calibration_version": version,
        "class_mapping": MAPPING,
    }
    assert calibrated_prediction(score - 1e-8, artifact, MAPPING)[0] == "negative"
    assert calibrated_prediction(score + 1e-8, artifact, MAPPING)[0] == "positive"
    with pytest.raises(ValueError, match="version does not match"):
        check_calibration_version(model_path, {"0": "positive", "1": "negative"}, artifact)


@pytest.mark.parametrize("temperature", [False, 0, -1, float("nan"), float("inf")])
def test_calibration_rejects_invalid_numeric_parameters(tmp_path, temperature):
    path = tmp_path / "calibration.json"
    path.write_text(
        json.dumps({"calibration_version": "v1-" + "a" * 64, "decision_threshold": 0.5, "temperature": temperature}),
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="finite numbers|must be positive"):
        read_calibration(path, "pytorch")


def test_calibration_requires_distinct_binary_labels(tmp_path):
    path = tmp_path / "label_mapping.json"
    path.write_text('{"0":"same","1":"same"}', encoding="utf-8")
    with pytest.raises(ValueError, match="distinct string labels"):
        read_class_mapping(path)


def test_packager_accepts_random_forest_with_explicit_score_source():
    from sklearn.ensemble import RandomForestClassifier

    estimator = RandomForestClassifier(n_estimators=2, random_state=42).fit([[0], [1], [2], [3]], [0, 0, 1, 1])
    check_binary_estimator(estimator, {"score_source": "predict_proba_logit"})
    with pytest.raises(ValueError, match="decision_function"):
        check_binary_estimator(estimator, {})


def test_check_pytorch_logit_model_rejects_probabilities_and_multiclass(monkeypatch):
    class Module:
        def __init__(self, *children):
            self._children = list(children)

        def children(self):
            return iter(self._children)

    class Sigmoid(Module):
        pass

    class Softmax(Module):
        pass

    class LogSoftmax(Module):
        pass

    class Linear(Module):
        def __init__(self, out_features):
            super().__init__()
            self.out_features = out_features

    nn_stub = ModuleType("torch.nn")
    nn_stub.Module = Module
    nn_stub.Sigmoid = Sigmoid
    nn_stub.Softmax = Softmax
    nn_stub.LogSoftmax = LogSoftmax
    monkeypatch.setitem(sys.modules, "torch.nn", nn_stub)
    monkeypatch.setattr(sys.modules["torch"], "nn", nn_stub, raising=False)

    check_pytorch_logit_model(Module(Linear(1)))
    with pytest.raises(ValueError, match="without a final Sigmoid or Softmax"):
        check_pytorch_logit_model(Module(Linear(1), Sigmoid()))
    with pytest.raises(ValueError, match="without a final Sigmoid or Softmax"):
        check_pytorch_logit_model(Module(Module(Linear(2), Softmax())))
    with pytest.raises(ValueError, match="1 output logit"):
        check_pytorch_logit_model(Module(Linear(2)))

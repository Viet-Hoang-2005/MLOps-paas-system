from unittest.mock import Mock

import pandas as pd
import pytest
from src import service as index
from src import loading


def make_service(monkeypatch, model):
    monkeypatch.setattr(index, "load_runtime_model", lambda *_: model)
    return index.DeepLearningModelService()


def test_load_runtime_model_uses_resolved_artifact(monkeypatch, tmp_path):
    monkeypatch.setattr(loading, "MODEL_ARTIFACT_DIR", tmp_path)
    model_dir = tmp_path / "source" / "model"
    model_dir.mkdir(parents=True)
    (model_dir / "MLmodel").write_text("x")
    load = Mock(return_value="loaded")
    monkeypatch.setattr(index.mlflow.pyfunc, "load_model", load)
    assert index.load_runtime_model() == "loaded"
    load.assert_called_once_with(str(model_dir))


def test_constructor_handles_load_failure(monkeypatch):
    monkeypatch.setattr(index, "load_runtime_model", Mock(side_effect=RuntimeError("bad")))
    service = index.DeepLearningModelService()
    assert service.model is None


@pytest.mark.parametrize(
    "payload,expected_rows",
    [
        ({"features": {"a": 1, "b": 2}, "model_version_id": "m"}, 1),
        ({"features": {"a": [1, 2], "b": [3, 4]}}, 2),
        ({"features": [[1, 2], [3, 4]]}, 2),
    ],
)
def test_predict_normalizes_payload(monkeypatch, payload, expected_rows):
    model = Mock()
    model.predict.side_effect = lambda frame: [1] * len(frame)
    service = make_service(monkeypatch, model)
    result = service.predict(payload)
    assert len(model.predict.call_args.args[0]) == expected_rows
    assert result["engine"] == "deep-learning-serving"


def test_predict_accepts_dataframe_and_numpy_like_result(monkeypatch):
    model = Mock()
    model.predict.return_value = pd.Series(["a", "b"])
    service = make_service(monkeypatch, model)
    result = service.predict(pd.DataFrame({"x": [1, 2]}))
    assert result["prediction"] == ["a", "b"]


def test_predict_rejects_unloaded_model(monkeypatch):
    service = make_service(monkeypatch, object())
    service.model = None
    with pytest.raises(RuntimeError, match="failed to load"):
        service.predict({"features": {"x": 1}})


def test_health_reports_model_state(monkeypatch):
    monkeypatch.setenv("MODEL_VERSION_ID", "version")
    service = make_service(monkeypatch, object())
    assert service.health()["model_loaded"] is True
    assert service.health()["model_version_id"] == "version"


def test_predict_applies_sigmoid_threshold_and_label_mapping_for_binary_logits(monkeypatch, tmp_path):
    import numpy as np

    (tmp_path / "MLmodel").write_text("x")
    (tmp_path / "label_mapping.json").write_text('{"0": "benign", "1": "fraud"}', encoding="utf-8")
    monkeypatch.setattr(loading, "MODEL_ARTIFACT_DIR", tmp_path)
    monkeypatch.setenv("DECISION_THRESHOLD", "0.89")

    model = Mock()
    # sigmoid(1.5) ~= 0.8176 < 0.89 => benign; sigmoid(3.0) ~= 0.9526 >= 0.89 => fraud
    model.predict.side_effect = [np.array([[1.5]], dtype=np.float32), np.array([[3.0]], dtype=np.float32)]
    service = make_service(monkeypatch, model)

    low = service.predict({"features": {"a": 1.0}})
    high = service.predict({"features": {"a": 2.0}})
    assert low["prediction"] == "benign"
    assert low["confidence"] == pytest.approx(18.24, abs=0.05)
    assert high["prediction"] == "fraud"
    assert high["confidence"] == pytest.approx(95.26, abs=0.05)


def test_predict_avoids_double_sigmoid_when_torch_module_ends_with_sigmoid(monkeypatch, tmp_path):
    import numpy as np
    import torch.nn as nn

    (tmp_path / "MLmodel").write_text("x")
    (tmp_path / "label_mapping.json").write_text('{"0": "benign", "1": "fraud"}', encoding="utf-8")
    monkeypatch.setattr(loading, "MODEL_ARTIFACT_DIR", tmp_path)
    monkeypatch.setenv("DECISION_THRESHOLD", "0.89")

    model = Mock()
    model._model_impl = Mock(pytorch_model=nn.Sequential(nn.Linear(2, 1), nn.Sigmoid()))
    model.predict.return_value = np.array([[0.90]], dtype=np.float32)
    service = make_service(monkeypatch, model)

    result = service.predict({"features": {"a": 1.0, "b": 2.0}})
    assert result["prediction"] == "fraud"
    assert result["confidence"] == pytest.approx(90.0, abs=0.05)


def test_predict_applies_softmax_and_label_mapping_for_multiclass_logits(monkeypatch, tmp_path):
    import numpy as np

    (tmp_path / "MLmodel").write_text("x")
    (tmp_path / "label_mapping.json").write_text('{"0": "a", "1": "b", "2": "c"}', encoding="utf-8")
    monkeypatch.setattr(loading, "MODEL_ARTIFACT_DIR", tmp_path)

    model = Mock()
    model.predict.return_value = np.array([[-1.0, 2.5, 0.0]], dtype=np.float32)
    service = make_service(monkeypatch, model)

    result = service.predict({"features": {"x": 1.0}})
    assert result["prediction"] == "b"
    assert result["confidence"] > 80.0

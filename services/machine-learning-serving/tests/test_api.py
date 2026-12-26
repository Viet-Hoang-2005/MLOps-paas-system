import json
from unittest.mock import Mock

import numpy as np
import pytest
from fastapi import HTTPException
from src import api as index


@pytest.mark.asyncio
async def test_root_health_lists_cache(monkeypatch):
    monkeypatch.setattr(index, "MODEL_CACHE", {"a": {}})
    body = await index.health_check()
    assert body["cached_models"] == ["a"]


@pytest.mark.asyncio
async def test_model_health_states(monkeypatch):
    monkeypatch.delenv("MODEL_VERSION_ID", raising=False)
    assert not (await index.model_health())["model_loaded"]
    monkeypatch.setenv("MODEL_VERSION_ID", "m")
    monkeypatch.setattr(index, "load_packaged_model", lambda *_: {"model": object()})
    assert (await index.model_health())["model_loaded"]
    monkeypatch.setattr(index, "load_packaged_model", Mock(side_effect=RuntimeError("bad")))
    assert "bad" in (await index.model_health())["error"]


@pytest.mark.asyncio
async def test_predict_requires_version_and_packaged_artifact(monkeypatch, tmp_path):
    monkeypatch.delenv("MODEL_VERSION_ID", raising=False)
    with pytest.raises(HTTPException) as exc:
        await index.predict(index.InferenceRequest(features={}))
    assert exc.value.status_code == 400
    monkeypatch.setenv("MODEL_VERSION_ID", "m")
    monkeypatch.setattr("src.loading.MODEL_ARTIFACT_DIR", tmp_path)
    with pytest.raises(HTTPException) as exc:
        await index.predict(index.InferenceRequest(features={}))
    assert exc.value.status_code == 503


@pytest.mark.asyncio
async def test_predict_reorders_features_maps_label_and_confidence(monkeypatch):
    class Raw:
        def predict_proba(self, frame):
            return np.array([[0.2, 0.8]])

    model = Mock()
    model.predict.return_value = np.array([1])
    model._model_impl = Raw()
    monkeypatch.setenv("MODEL_VERSION_ID", "m")
    monkeypatch.setenv("TENANT_ID", "tenant")
    monkeypatch.setattr(
        index,
        "load_packaged_model",
        lambda *_: {
            "model": model,
            "expected_features": ["b", "a"],
            "label_mapping": {1: "attack"},
        },
    )
    response = await index.predict(index.InferenceRequest(features={"a": 1, "b": 2}))
    body = json.loads(response.body)
    assert body["prediction"] == "attack"
    assert body["confidence"] == 80.0
    assert body["positive_class_probability"] is None
    assert body["decision_threshold"] is None
    assert body["calibration_version"] is None
    assert body["class_mapping"] == {}
    assert list(model.predict.call_args.args[0].columns) == ["b", "a"]


@pytest.mark.asyncio
async def test_predict_calibrated_sklearn_endpoint_contract(monkeypatch, tmp_path):
    import importlib.util
    import sys
    from pathlib import Path
    from sklearn.linear_model import LogisticRegression
    from src import loading

    cal_path = Path(__file__).resolve().parents[2] / "model-packager" / "src" / "mlops_calibration.py"
    spec = importlib.util.spec_from_file_location("mlops_calibration", cal_path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    monkeypatch.setitem(sys.modules, "mlops_calibration", mod)

    estimator = LogisticRegression(class_weight="balanced", random_state=42).fit(
        np.array([[-2.0, 0.0], [2.0, 1.0]]), np.array([0, 1])
    )
    version = "v1-" + "c" * 64
    mapping = {"0": "NO", "1": "<30"}
    (tmp_path / "MLmodel").write_text("flavor: sklearn\n")
    (tmp_path / "label_mapping.json").write_text(json.dumps(mapping), encoding="utf-8")
    (tmp_path / "calibration.json").write_text(
        json.dumps(
            {
                "slope": 1.2,
                "intercept": -0.3,
                "decision_threshold": 0.4,
                "calibration_version": version,
            }
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("MLOPS_HAS_CALIBRATION", "1")
    monkeypatch.setenv("MODEL_VERSION_ID", "m-cal")
    monkeypatch.setenv("TENANT_ID", "tenant")
    monkeypatch.setattr(loading, "MODEL_ARTIFACT_DIR", tmp_path)
    loading.MODEL_CACHE.clear()
    import mlflow.models
    import mlflow.sklearn

    monkeypatch.setattr(mlflow.models.Model, "load", lambda *_: type("M", (), {"signature": None})())
    monkeypatch.setattr(mlflow.sklearn, "load_model", lambda *_: estimator)

    response = await index.predict(index.InferenceRequest(features={"f0": 2.0, "f1": 1.0}))
    body = json.loads(response.body)
    assert body["prediction"] == "<30"
    assert 0.0 <= body["positive_class_probability"] <= 1.0
    assert body["decision_threshold"] == 0.4
    assert body["calibration_version"] == version
    assert body["class_mapping"] == mapping
    assert body["confidence"] == round(100 * body["positive_class_probability"], 2)


@pytest.mark.asyncio
async def test_predict_missing_expected_feature(monkeypatch):
    monkeypatch.setenv("MODEL_VERSION_ID", "m")
    monkeypatch.setattr(
        index,
        "load_packaged_model",
        lambda *_: {"model": Mock(), "expected_features": ["a", "b"]},
    )
    with pytest.raises(HTTPException) as exc:
        await index.predict(index.InferenceRequest(features={"a": 1}))
    assert exc.value.status_code == 400


@pytest.mark.asyncio
async def test_predict_feature_name_value_error(monkeypatch):
    model = Mock()
    model.predict.side_effect = ValueError("feature_names mismatch")
    monkeypatch.setenv("MODEL_VERSION_ID", "m")
    monkeypatch.setattr(index, "load_packaged_model", lambda *_: {"model": model})
    with pytest.raises(HTTPException) as exc:
        await index.predict(index.InferenceRequest(features={"a": 1}))
    assert exc.value.status_code == 400
    assert exc.value.detail["error"] == "Invalid feature columns"


@pytest.mark.asyncio
async def test_predict_generic_error_is_500(monkeypatch):
    model = Mock()
    model.predict.side_effect = RuntimeError("boom")
    monkeypatch.setenv("MODEL_VERSION_ID", "m")
    monkeypatch.setattr(index, "load_packaged_model", lambda *_: {"model": model})
    with pytest.raises(HTTPException) as exc:
        await index.predict(index.InferenceRequest(features={"a": 1}))
    assert exc.value.status_code == 500


@pytest.mark.asyncio
async def test_reject_before_inference(monkeypatch, tmp_path):
    from pathlib import Path

    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "model-packager/src"))
    monkeypatch.setenv("MLOPS_HAS_INPUT_RULES", "1")
    (tmp_path / "MLmodel").touch()
    (tmp_path / "input_schema.json").write_text(
        '{"properties":{"days":{}},"x-mlops-rules":{"days":{"type":"integer","min":1}}}'
    )
    monkeypatch.setattr("src.loading.MODEL_ARTIFACT_DIR", tmp_path)
    model = Mock()
    model.metadata.signature = None
    monkeypatch.setattr("src.loading.mlflow.pyfunc.load_model", lambda *_: model)
    monkeypatch.setattr("src.loading.MODEL_CACHE", {})
    monkeypatch.setenv("MODEL_VERSION_ID", "v")
    with pytest.raises(HTTPException) as error:
        await index.predict(index.InferenceRequest(features={"days": 0}))
    assert error.value.status_code == 422
    assert error.value.detail == [{"column": "days", "reason": "below_min"}]
    model.predict.assert_not_called()

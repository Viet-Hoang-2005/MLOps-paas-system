import json
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from fastapi import HTTPException
from src import loading


def test_model_artifact_dir_prefers_packaged_source(monkeypatch, tmp_path):
    monkeypatch.setattr(loading, "MODEL_ARTIFACT_DIR", tmp_path)
    assert loading.model_artifact_dir() == tmp_path
    source = tmp_path / "source"
    source.mkdir()
    assert loading.model_artifact_dir() == source


def test_resolve_mlflow_model_dir_root_nested_and_missing(tmp_path):
    (tmp_path / "MLmodel").write_text("x")
    assert loading.resolve_mlflow_model_dir(tmp_path) == tmp_path
    (tmp_path / "MLmodel").unlink()
    nested = tmp_path / "nested"
    nested.mkdir()
    (nested / "MLmodel").write_text("x")
    assert loading.resolve_mlflow_model_dir(tmp_path) == nested
    (nested / "MLmodel").unlink()
    with pytest.raises(FileNotFoundError):
        loading.resolve_mlflow_model_dir(tmp_path)


def test_load_model_cache_and_signature(monkeypatch, tmp_path):
    (tmp_path / "MLmodel").write_text("x")
    inputs = [
        SimpleNamespace(name="a", type=SimpleNamespace(name="double")),
        SimpleNamespace(name="b", type=SimpleNamespace(name="string")),
    ]
    model = SimpleNamespace(metadata=SimpleNamespace(signature=SimpleNamespace(inputs=inputs)))
    load = Mock(return_value=model)
    monkeypatch.setattr(loading.mlflow.pyfunc, "load_model", load)
    monkeypatch.setattr(loading, "MODEL_ARTIFACT_DIR", tmp_path)
    loading.MODEL_CACHE.clear()

    first = loading.load_packaged_model("m", "v1")
    second = loading.load_packaged_model("m", "v1")
    loading.load_packaged_model("m", "v2")

    assert first is second
    assert first["expected_features"] == ["a", "b"]
    assert first["float64_features"] == ["a"]
    assert load.call_count == 2


def test_load_label_mapping_list_becomes_dictionary(monkeypatch, tmp_path):
    (tmp_path / "MLmodel").write_text("x")
    (tmp_path / "label_classes.json").write_text(json.dumps(["safe", "attack"]))
    model = SimpleNamespace(metadata=SimpleNamespace(signature=None))
    monkeypatch.setattr(loading.mlflow.pyfunc, "load_model", lambda *_: model)
    monkeypatch.setattr(loading, "MODEL_ARTIFACT_DIR", tmp_path)
    loading.MODEL_CACHE.clear()
    loaded = loading.load_packaged_model("m")
    assert loaded["label_mapping"] == {0: "safe", 1: "attack"}


def test_load_label_mapping_skips_unrelated_json_and_invalid_candidate(monkeypatch, tmp_path):
    (tmp_path / "MLmodel").write_text("x")
    (tmp_path / "input_example.json").write_text('{"features": [1]}')
    (tmp_path / "label_mapping.json").write_text("not json")
    (tmp_path / "label_classes_v1.json").write_text(json.dumps(["BENIGN", "DDoS"]))
    model = SimpleNamespace(metadata=SimpleNamespace(signature=None))
    monkeypatch.setattr(loading.mlflow.pyfunc, "load_model", lambda *_: model)
    monkeypatch.setattr(loading, "MODEL_ARTIFACT_DIR", tmp_path)
    loading.MODEL_CACHE.clear()

    loaded = loading.load_packaged_model("m")

    assert loaded["label_mapping"] == {0: "BENIGN", 1: "DDoS"}


def test_load_model_rejects_missing_packaged_artifact(monkeypatch, tmp_path):
    monkeypatch.setattr(loading, "MODEL_CACHE", {})
    monkeypatch.setattr(loading, "MODEL_ARTIFACT_DIR", tmp_path / "missing")
    with pytest.raises(HTTPException) as exc:
        loading.load_packaged_model("m")
    assert exc.value.status_code == 503
    assert "MLmodel" in exc.value.detail

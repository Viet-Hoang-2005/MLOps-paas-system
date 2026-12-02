import pytest
from src import loading


def test_model_artifact_dir_prefers_packaged_source(monkeypatch, tmp_path):
    monkeypatch.setattr(loading, "MODEL_ARTIFACT_DIR", tmp_path)
    assert loading.model_artifact_dir() == tmp_path
    source = tmp_path / "source"
    source.mkdir()
    assert loading.model_artifact_dir() == source


def test_resolve_mlflow_model_dir(tmp_path):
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


def test_load_label_mapping_and_threshold(monkeypatch, tmp_path):
    (tmp_path / "MLmodel").write_text("x")
    (tmp_path / "label_mapping.json").write_text('{"0": "benign", "1": "fraud"}', encoding="utf-8")
    (tmp_path / "metrics.json").write_text('{"best_threshold": 0.89}', encoding="utf-8")

    assert loading.load_label_mapping(tmp_path, tmp_path) == {"0": "benign", "1": "fraud"}
    assert loading.load_decision_threshold(tmp_path, tmp_path) == pytest.approx(0.89)

    monkeypatch.setenv("DECISION_THRESHOLD", "0.75")
    assert loading.load_decision_threshold(tmp_path, tmp_path) == pytest.approx(0.75)

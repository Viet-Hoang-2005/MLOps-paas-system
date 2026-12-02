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

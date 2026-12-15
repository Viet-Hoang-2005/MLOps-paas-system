"""Tests for the Bank Marketing HistGradientBoosting training workspace script."""

import importlib.util
import json
import shutil
import sys
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import pytest

FOLDER = Path(__file__).resolve().parents[1]
MODEL = FOLDER.parent
PACKAGER = FOLDER.parents[2] / "services" / "model-packager"
SPEC = importlib.util.spec_from_file_location("bank_marketing_trainer", FOLDER / "train.py")
trainer = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(trainer)
SECURITY = importlib.util.spec_from_file_location("packager_security", PACKAGER / "src" / "security.py")
security = importlib.util.module_from_spec(SECURITY)
SECURITY.loader.exec_module(security)
CALIBRATION = importlib.util.spec_from_file_location("mlops_calibration", PACKAGER / "src" / "mlops_calibration.py")
calibration = importlib.util.module_from_spec(CALIBRATION)
CALIBRATION.loader.exec_module(calibration)

CATEGORIES = {
    "job": ["admin.", "blue-collar", "services", "unknown"],
    "marital": ["married", "single", "unknown"],
    "education": ["basic.4y", "high.school", "university.degree", "unknown"],
    "default": ["no", "unknown"],
    "housing": ["no", "yes", "unknown"],
    "loan": ["no", "yes", "unknown"],
    "contact": ["cellular", "telephone"],
    "month": ["may", "jun", "oct"],
    "day_of_week": ["mon", "tue", "fri"],
    "poutcome": ["nonexistent", "failure", "success"],
}


def synthetic(rows=600, seed=3):
    rng = np.random.default_rng(seed)
    frame = pd.DataFrame({name: rng.choice(values, rows) for name, values in CATEGORIES.items()})
    frame["age"] = rng.integers(18, 90, rows)
    frame["campaign"] = rng.integers(1, 20, rows)
    frame["pdays"] = rng.choice([999, 3, 6], rows)
    frame["previous"] = rng.integers(0, 4, rows)
    frame["emp.var.rate"] = rng.choice([1.4, -1.8, -3.4], rows)
    frame["cons.price.idx"] = rng.normal(93.5, 0.5, rows)
    frame["cons.conf.idx"] = rng.normal(-40, 4, rows)
    frame["euribor3m"] = rng.uniform(0.6, 5, rows)
    frame["nr.employed"] = rng.choice([5191, 5099, 5228], rows)
    odds = 0.4 * (frame["euribor3m"] < 2) + 1.5 * (frame["poutcome"] == "success") - 2.2
    frame["y"] = np.where(rng.random(rows) < 1 / (1 + np.exp(-odds)), "yes", "no")
    return frame


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    root = tmp_path / "input"
    root.mkdir()
    for name in ("config.json", "feature_schema.json"):
        shutil.copyfile(FOLDER / name, root / name)
    frame = synthetic()
    for name, part in {
        "train": frame.iloc[:300], "validation": frame.iloc[300:400],
        "calibration": frame.iloc[400:500], "reference": frame.iloc[500:],
    }.items():
        part.to_csv(root / f"{name}.csv", index=False)
    monkeypatch.setenv("SM_CHANNEL_TRAIN", str(root))
    for key, name in (("SM_MODEL_DIR", "model"), ("SM_OUTPUT_DIR", "output"), ("MLOPS_WORK_DIR", "work")):
        monkeypatch.setenv(key, str(tmp_path / name))
    monkeypatch.chdir(tmp_path)
    return root, frame


def test_schema_is_the_p0_contract():
    numeric, categorical, order = trainer.load_schema(FOLDER, "feature_schema.json")
    assert (len(numeric), len(categorical), len(order)) == (9, 10, 19)
    assert "duration" not in order
    assert json.loads((MODEL / "feature_schema.json").read_text()) == json.loads(
        (FOLDER / "feature_schema.json").read_text()
    )


def test_default_config_matches_the_p0_recipe():
    config = json.loads((FOLDER / "config.json").read_text())
    assert set(config) <= set(trainer.DEFAULTS)
    assert config["class_weight"] == "balanced" and config["early_stopping"] is False


@pytest.mark.parametrize(
    "option,value",
    [("random_state", True), ("max_iter", 0), ("learning_rate", 0), ("class_weight", "auto"),
     ("early_stopping", "yes"), ("min_samples_leaf", 0), ("unknown", 1)],
)
def test_config_rejects_invalid_options(workspace, option, value):
    root, _ = workspace
    config = json.loads((root / "config.json").read_text())
    config[option] = value
    (root / "config.json").write_text(json.dumps(config))
    with pytest.raises(ValueError):
        trainer.load_config(root, "config.json", {})


def test_semicolon_csv_is_read(tmp_path):
    path = tmp_path / "part.csv"
    synthetic(40).to_csv(path, index=False, sep=";")
    numeric, categorical, order = trainer.load_schema(FOLDER, "feature_schema.json")
    frame, labels = trainer.load_data(path, order, numeric, "y")
    assert list(frame.columns) == order and set(labels) == {0, 1}


def test_training_exports_a_valid_calibrated_binary_model(workspace, tmp_path):
    root, _ = workspace
    trainer.main([])
    model = joblib.load(tmp_path / "model" / "model.joblib")
    assert model.classes_.tolist() == [0, 1]
    out = tmp_path / "output"
    mapping = calibration.read_class_mapping(out / "label_mapping.json")
    assert mapping == {"0": "Not subscribed", "1": "Subscribed"}
    parameters = calibration.read_calibration(out / "calibration.json", "sklearn")
    calibration.check_calibration_version(tmp_path / "model" / "model.joblib", mapping, parameters)
    calibration.check_binary_estimator(model)
    if hasattr(joblib.numpy_pickle, "_read_fileobject"):  # the scanner needs the pinned joblib 1.3.2
        security.validate_pickle_file(tmp_path / "model" / "model.joblib")
    schema = json.loads((out / "input_schema.json").read_text())
    assert schema["x-feature-order"] == list(model.feature_names_in_)
    frame = pd.read_csv(root / "reference.csv")[list(model.feature_names_in_)]
    label, _, metadata = calibration.calibrated_prediction(
        float(model.decision_function(frame.iloc[[0]])[0]), parameters, mapping
    )
    assert label in mapping.values() and 0 < metadata["positive_class_probability"] < 1


def test_partitions_must_be_distinct(workspace, tmp_path):
    root, _ = workspace
    shutil.copyfile(root / "train.csv", root / "reference.csv")
    with pytest.raises(trainer.TrainingError, match="distinct CSV"):
        trainer.main([])
    assert not (tmp_path / "model" / "model.joblib").exists()


def test_the_model_directory_must_be_empty(workspace, tmp_path):
    (tmp_path / "model").mkdir()
    (tmp_path / "model" / "stale.bin").write_bytes(b"x")
    with pytest.raises(ValueError, match="empty"):
        trainer.main([])

import csv
import importlib.util
import io
import json
import math
import warnings
from pathlib import Path

import joblib
import pandas as pd
import pytest

BASE = Path(__file__).resolve().parents[1]
PACKAGER = BASE.parents[1] / "services" / "model-packager" / "src"


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


prepare = load("prepare_bank_marketing", BASE / "scripts" / "prepare_bank_marketing.py")
calibration = load("mlops_calibration", PACKAGER / "mlops_calibration.py")
security = load("packager_security", PACKAGER / "security.py")
SOURCE = json.loads((BASE / "data-source.json").read_text())
EXPECTED = json.loads((BASE / "fixtures" / "expected_scores.json").read_text())
ARTIFACTS = BASE / "artifacts"


def test_the_split_follows_the_p0_hash_rule():
    names = [prepare.split_of(index) for index in range(2000)]
    assert names[:5] == [prepare.split_of(index) for index in range(5)]
    shares = {name: names.count(name) / 2000 for name, _, _ in prepare.SPLITS}
    assert shares["train"] == pytest.approx(0.40, abs=0.04)
    assert shares["replay"] == pytest.approx(0.20, abs=0.04)


def test_prepare_partitions_every_row_once(tmp_path):
    source = tmp_path / "bank.csv"
    rows = [dict.fromkeys(SOURCE["columns"], "1") | {"y": "yes" if i % 5 == 0 else "no"} for i in range(300)]
    with source.open("w", newline="") as stream:
        writer = csv.DictWriter(stream, SOURCE["columns"], delimiter=";", lineterminator="\r\n")
        writer.writeheader()
        writer.writerows(rows)
    manifest = prepare.write_all(source, tmp_path / "out")
    assert sum(part["rows"] for part in manifest.values()) == 300
    replay = pd.read_csv(tmp_path / "out" / "replay.csv")
    assert list(replay.columns)[:2] == ["row_id", "age"] and "duration" not in replay.columns
    assert replay["row_id"].is_monotonic_increasing
    assert "row_id" not in pd.read_csv(tmp_path / "out" / "train.csv").columns


def test_the_fixture_is_a_raw_csv_sample_that_contains_the_scored_rows():
    lines = (BASE / "fixtures" / "bank-additional-sample.csv").read_bytes().decode().splitlines()
    assert lines[0].replace('"', "").split(";") == SOURCE["columns"]
    frame = pd.read_csv(io.StringIO("\n".join(lines)), sep=";")
    assert len(frame) > 50 and set(frame["y"]) == {"yes", "no"}
    for row in (row for row in EXPECTED["rows"] if row["row_id"] is not None):
        assert any(frame["age"].eq(row["features"]["age"]) & frame["euribor3m"].eq(row["features"]["euribor3m"]))


def test_artifacts_satisfy_the_packager_contract():
    mapping = calibration.read_class_mapping(ARTIFACTS / "label_mapping.json")
    parameters = calibration.read_calibration(ARTIFACTS / "calibration.json", "sklearn")
    calibration.check_calibration_version(ARTIFACTS / "model.joblib", mapping, parameters)
    assert EXPECTED["calibration_version"] == parameters["calibration_version"]
    assert mapping == EXPECTED["class_mapping"]
    schema = json.loads((ARTIFACTS / "input_schema.json").read_text())
    assert schema["x-feature-order"] == json.loads((BASE / "feature_schema.json").read_text())["feature_order"]


def test_expected_scores_follow_the_platform_calibration_contract():
    parameters = json.loads((ARTIFACTS / "calibration.json").read_text())
    mapping = EXPECTED["class_mapping"]
    probabilities = []
    for row in EXPECTED["rows"]:
        label, _, metadata = calibration.calibrated_prediction(row["decision_score"], parameters, mapping)
        assert metadata["positive_class_probability"] == pytest.approx(row["positive_class_probability"], abs=1e-12)
        assert label == row["label"]
        probabilities.append(row["positive_class_probability"])
    assert min(probabilities) < 0.001 and max(probabilities) > 0.9
    assert {row["label"] for row in EXPECTED["rows"]} == set(mapping.values())


def test_the_model_reproduces_the_expected_scores():
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        model = joblib.load(ARTIFACTS / "model.joblib")
    assert model.classes_.tolist() == [0, 1]
    frame = pd.DataFrame([row["features"] for row in EXPECTED["rows"]])[list(model.feature_names_in_)]
    scores = model.decision_function(frame)
    for score, row in zip(scores, EXPECTED["rows"], strict=True):
        assert math.isclose(score, row["decision_score"], rel_tol=1e-6, abs_tol=1e-9)


@pytest.mark.skipif(
    not hasattr(joblib.numpy_pickle, "_read_fileobject"), reason="the packager scanner needs the pinned joblib 1.3.2"
)
def test_the_model_passes_the_packager_pickle_allowlist():
    security.validate_pickle_file(ARTIFACTS / "model.joblib")

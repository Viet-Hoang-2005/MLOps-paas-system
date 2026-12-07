import importlib.util
import json
import sys
from pathlib import Path

import pandas as pd
import pytest

MODELS_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(MODELS_ROOT))
from dataset_snapshot import ROLES, assemble_retrain, seal, verify


def load_preparer(model, script):
    spec = importlib.util.spec_from_file_location(script, MODELS_ROOT / model / "scripts" / f"{script}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def build_bundle(tmp_path, *, overlap=False):
    schema = tmp_path / "schema.json"
    schema.write_text(json.dumps({"feature_order": ["feature"]}), encoding="utf-8")
    partitions = {
        role: pd.DataFrame({
            "sample_id": [f"{role}-0", f"{role}-1"],
            "patient_nbr": [f"{role}-patient"] * 2,
            "feature": [role, "001"],
            "Label": ["neg", "pos"],
        })
        for role in ROLES
    }
    if overlap:
        partitions["reference"]["patient_nbr"] = "calibration-patient"
    return seal(
        tmp_path / "snapshots", source={"dataset": "fixture", "sha256": "checksum"},
        partitions=partitions, schema_path=schema, seed=42, recipe="fixture",
        metadata_columns=["patient_nbr"], positive_label="pos",
    )


def test_sealed_bundle_is_repeatable_and_detects_mutation(tmp_path):
    bundle = build_bundle(tmp_path)
    assert build_bundle(tmp_path) == bundle
    assert all(value == {"rows": 2, "positive_rows": 1} for value in verify(bundle)["partitions"].values())
    assert list(pd.read_csv(bundle / "replay_features.csv").columns) == ["sample_id", "feature"]
    (bundle / "reference.csv").write_text("changed", encoding="utf-8")
    with pytest.raises(ValueError, match="checksum"):
        verify(bundle)
    with pytest.raises(ValueError, match="checksum"):
        build_bundle(tmp_path)


def test_patient_overlap_is_blocked_before_publication(tmp_path):
    with pytest.raises(ValueError, match="overlapping patient"):
        build_bundle(tmp_path, overlap=True)
    assert not list((tmp_path / "snapshots").iterdir())


@pytest.mark.parametrize(("sample_id", "pool", "valid"), [
    ("replay-1", "train", True), ("replay-1", "verify", False),
    ("replay-1", "gate", False), ("historical_holdout-1", "train", False),
])
def test_consume_only_released_replay_rows(tmp_path, sample_id, pool, valid):
    bundle = build_bundle(tmp_path)
    (bundle / "replay_labels.csv").unlink()
    released = tmp_path / "released.csv"
    released.write_text(f"sample_id,pool,Label\n{sample_id},{pool},neg\n", encoding="utf-8")
    output = tmp_path / "retrain.csv"
    if valid:
        assert assemble_retrain(bundle, released, output) == 3
        result = pd.read_csv(output, dtype=str)
        assert result.iloc[-1].to_dict() == {"feature": "001", "Label": "neg"}
    else:
        with pytest.raises(ValueError, match="train pool|unknown replay ID"):
            assemble_retrain(bundle, released, output)
        assert not output.exists()


def test_baf_temporal_partitions_and_replay_order(tmp_path):
    prepare = load_preparer("baf-mlp", "prepare_baf_data")
    schema = tmp_path / "schema.json"
    schema.write_text('{"feature_order":["category"],"categorical_features":["category"]}', encoding="utf-8")
    source = tmp_path / "Base.csv"
    rows = [
        {"month": month, "fraud_bool": label, "category": "001"}
        for month in reversed(range(8)) for label in (0, 1) * 4
    ]
    pd.DataFrame(rows).to_csv(source, index=False)
    bundle = prepare.prepare_ct_snapshot(source, tmp_path / "snapshots", schema, 42)
    expected_months = {
        "initial_train": {0, 1, 2, 3}, "validation": {4}, "calibration": {4},
        "reference": {5}, "historical_holdout": {5}, "replay": {6, 7},
    }
    for role, months in expected_months.items():
        assert set(pd.read_csv(bundle / f"{role}.metadata.csv")["month"]) == months
    order = pd.read_csv(bundle / "replay.metadata.csv")
    assert order["month"].is_monotonic_increasing
    assert order["order"].tolist() == list(range(16))
    assert pd.read_csv(bundle / "reference.csv", dtype=str)["category"].eq("001").all()


def test_diabetes_preserves_phase_1_1_patient_groups_and_splits_report(tmp_path):
    prepare = load_preparer("diabetes-logreg", "prepare_diabetes_data")
    source = tmp_path / "diabetic_data.csv"
    source.write_text("the raw source fixture", encoding="utf-8")
    count = 240
    frame = pd.DataFrame({col: [1] * count for col in prepare.FEATURE_ORDER})
    frame["patient_nbr"] = [i // 2 for i in range(count)]
    frame["encounter_id"] = range(count)
    frame["readmit_30_days"] = [i % 2 for i in range(count)]
    frame["Label"] = frame["readmit_30_days"].map({0: prepare.NEGATIVE_LABEL, 1: prepare.POSITIVE_LABEL})
    baseline = prepare.calibration_partitions(frame, 445)
    bundle = prepare.prepare_ct_snapshot(frame, source, tmp_path / "snapshots", 445)
    actual = {role: set(pd.read_csv(bundle / f"{role}.metadata.csv")["patient_nbr"]) for role in ROLES}
    for role, old in {"initial_train": "train", "validation": "validation", "calibration": "calibration",
                      "replay": "replay"}.items():
        assert actual[role] == set(baseline[old]["patient_nbr"])
    assert actual["reference"].isdisjoint(actual["historical_holdout"])
    assert actual["reference"] | actual["historical_holdout"] == set(baseline["report"]["patient_nbr"])

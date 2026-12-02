"""Tests for models/baf-mlp/scripts/prepare_baf_data.py."""

import importlib.util
from pathlib import Path

import numpy as np
import pandas as pd

SCRIPTS_DIR = Path(__file__).resolve().parents[1]
BAF_ROOT = SCRIPTS_DIR.parent
SPEC = importlib.util.spec_from_file_location("prepare_baf_data", SCRIPTS_DIR / "prepare_baf_data.py")
prep = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(prep)


def _synthetic_baf_raw(rows_per_month: int = 20, extra_cols: bool = False) -> pd.DataFrame:
    feature_order = prep.load_feature_order(BAF_ROOT / "training" / "feature_schema.json")
    categorical = {"payment_type", "employment_status", "housing_status", "source", "device_os"}
    rng = np.random.default_rng(7)
    frames = []
    for month in range(8):
        fraud = np.zeros(rows_per_month, dtype=int)
        fraud[: max(2, rows_per_month // 5)] = 1
        row_data = {"fraud_bool": fraud}
        for col in feature_order:
            if col in categorical:
                row_data[col] = rng.choice(["A", "B", "C"], size=rows_per_month)
            else:
                row_data[col] = rng.uniform(0, 100, size=rows_per_month)
        row_data["month"] = np.full(rows_per_month, month, dtype=int)
        if extra_cols:
            row_data["x1"] = rng.normal(size=rows_per_month)
            row_data["x2"] = rng.normal(size=rows_per_month)
        frames.append(pd.DataFrame(row_data))
    return pd.concat(frames, ignore_index=True)


def test_prepare_datasets_generates_train_reference_test_and_variant(tmp_path):
    raw_csv = tmp_path / "baf_data.csv"
    variant_csv = tmp_path / "Variant III.csv"
    out_dir = tmp_path / "out"
    _synthetic_baf_raw(20).to_csv(raw_csv, index=False)
    _synthetic_baf_raw(15, extra_cols=True).to_csv(variant_csv, index=False)

    summary = prep.prepare_datasets(
        input_csv=raw_csv,
        output_dir=out_dir,
        schema_path=BAF_ROOT / "training" / "feature_schema.json",
        variant_csv=variant_csv,
        reference_rows=30,
        test_sample_rows=10,
        variant_rows=12,
    )

    assert set(summary) == {
        "training_data.csv",
        "reference_data.csv",
        "test_data.csv",
        "test_sample.csv",
        "drift_test_variant.csv",
    }

    train_df = pd.read_csv(out_dir / "training_data.csv")
    assert set(train_df["month"].unique()) == {0, 1, 2, 3, 4, 5}
    assert "fraud_bool" in train_df.columns
    assert len(train_df.columns) == 32

    for name, expected_rows in (
        ("reference_data.csv", 30),
        ("test_data.csv", 40),
        ("test_sample.csv", 10),
        ("drift_test_variant.csv", 12),
    ):
        frame = pd.read_csv(out_dir / name)
        assert len(frame) == expected_rows
        assert len(frame.columns) == 31
        assert "Label" in frame.columns
        assert "fraud_bool" not in frame.columns
        assert "month" not in frame.columns
        assert "x1" not in frame.columns
        assert set(frame["Label"].unique()) <= {"Legitimate", "Fraud"}

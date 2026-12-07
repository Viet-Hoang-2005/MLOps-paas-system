"""Prepare BAF-MLP datasets for MLOps-PaaS Training, Serving, and Drift Monitoring.

Splits raw ``data/baf_data.csv`` temporally by ``month``:
- ``training_data.csv``: months 0..5 with all 32 original columns for ``training/train.py``.
- ``reference_data.csv``: stratified sample from months 0..5 (30 features + ``Label``, no ``month``)
  compatible with Evidently Data Drift baseline expectations.
- ``test_data.csv`` & ``test_sample.csv``: unseen months 6..7 (30 features + ``Label``, no ``month``)
  compatible with Run Prediction Test and production traffic replay.
- ``drift_test_variant.csv`` (optional): sample from ``Variant I.csv`` / ``Variant III.csv``
  with only the 30 raw features + ``Label`` for triggering drift alerts.
"""

import argparse
import json
import sys
from pathlib import Path

import pandas as pd
from sklearn.model_selection import train_test_split

BAF_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BAF_ROOT.parent))
from dataset_snapshot import seal, sha256

DEFAULT_INPUT_CSV = BAF_ROOT / "data" / "baf_data.csv"
DEFAULT_VARIANT_CSV = BAF_ROOT / "data" / "Variant I.csv"
DEFAULT_SCHEMA_PATH = BAF_ROOT / "training" / "feature_schema.json"
DEFAULT_OUTPUT_DIR = BAF_ROOT / "data"

LABEL_TEXT = {0: "Legitimate", 1: "Fraud"}


def load_feature_order(schema_path: Path) -> list[str]:
    payload = json.loads(schema_path.read_text(encoding="utf-8"))
    features = payload.get("feature_order")
    if not isinstance(features, list) or not features:
        raise ValueError(f"feature_order missing in {schema_path}")
    return list(features)


def stratified_sample(df: pd.DataFrame, target_rows: int | None, label_col: str, seed: int) -> pd.DataFrame:
    if target_rows is None or target_rows >= len(df):
        return df.sample(frac=1.0, random_state=seed).reset_index(drop=True)
    if target_rows <= 0:
        raise ValueError("Sample size must be positive.")
    labels = df[label_col]
    if labels.nunique() >= 2 and target_rows >= labels.nunique():
        sampled, _ = train_test_split(
            df,
            train_size=target_rows,
            random_state=seed,
            stratify=labels,
        )
        return sampled.reset_index(drop=True)
    return df.sample(n=target_rows, random_state=seed).reset_index(drop=True)


def format_serving_frame(df: pd.DataFrame, feature_order: list[str]) -> pd.DataFrame:
    """Keep strictly the 30 raw features + text ``Label`` (dropping ``month`` and extras)."""
    out = df[feature_order].copy()
    fraud_numeric = pd.to_numeric(df["fraud_bool"], errors="raise").astype(int)
    out["Label"] = fraud_numeric.map(LABEL_TEXT)
    if out["Label"].isna().any():
        raise ValueError("Unexpected fraud_bool values outside {0, 1}.")
    return out


def prepare_datasets(
    *,
    input_csv: Path,
    output_dir: Path,
    schema_path: Path = DEFAULT_SCHEMA_PATH,
    variant_csv: Path | None = None,
    train_months: tuple[int, ...] = (0, 1, 2, 3, 4, 5),
    test_months: tuple[int, ...] = (6, 7),
    reference_rows: int = 50_000,
    test_sample_rows: int = 5_000,
    test_rows: int | None = None,
    variant_rows: int = 10_000,
    seed: int = 42,
) -> dict[str, dict]:
    feature_order = load_feature_order(schema_path)
    df = pd.read_csv(input_csv, low_memory=False)
    required = set(feature_order) | {"fraud_bool", "month"}
    missing = sorted(required - set(df.columns))
    if missing:
        raise ValueError(f"Missing required columns in {input_csv}: {missing}")

    output_dir.mkdir(parents=True, exist_ok=True)
    summary: dict[str, dict] = {}

    train_df = df.loc[df["month"].isin(train_months)].reset_index(drop=True)
    test_df = df.loc[df["month"].isin(test_months)].reset_index(drop=True)
    if train_df.empty:
        raise ValueError(f"No rows found for train_months={train_months}.")
    if test_df.empty:
        raise ValueError(f"No rows found for test_months={test_months}.")

    # 1. training_data.csv (32 original columns for train.py)
    training_path = output_dir / "training_data.csv"
    train_df.to_csv(training_path, index=False)
    summary["training_data.csv"] = {
        "rows": len(train_df),
        "cols": len(train_df.columns),
        "months": sorted(int(m) for m in train_df["month"].unique()),
    }

    # 2. reference_data.csv (stratified sample from training months, 30 features + Label)
    ref_sample = stratified_sample(train_df, reference_rows, "fraud_bool", seed)
    ref_out = format_serving_frame(ref_sample, feature_order)
    reference_path = output_dir / "reference_data.csv"
    ref_out.to_csv(reference_path, index=False)
    summary["reference_data.csv"] = {
        "rows": len(ref_out),
        "cols": len(ref_out.columns),
        "fraud_rate": round(float((ref_out["Label"] == "Fraud").mean()), 6),
    }

    # 3. test_data.csv (unseen months 6..7, 30 features + Label)
    test_export_source = stratified_sample(test_df, test_rows, "fraud_bool", seed) if test_rows else test_df
    test_out = format_serving_frame(test_export_source, feature_order)
    test_path = output_dir / "test_data.csv"
    test_out.to_csv(test_path, index=False)
    summary["test_data.csv"] = {
        "rows": len(test_out),
        "cols": len(test_out.columns),
        "fraud_rate": round(float((test_out["Label"] == "Fraud").mean()), 6),
    }

    # 4. test_sample.csv (lightweight stratified sample for browser Run Prediction Test)
    sample_source = stratified_sample(test_df, test_sample_rows, "fraud_bool", seed)
    sample_out = format_serving_frame(sample_source, feature_order)
    sample_path = output_dir / "test_sample.csv"
    sample_out.to_csv(sample_path, index=False)
    summary["test_sample.csv"] = {
        "rows": len(sample_out),
        "cols": len(sample_out.columns),
        "fraud_rate": round(float((sample_out["Label"] == "Fraud").mean()), 6),
    }

    # 5. drift_test_variant.csv (optional variant data with 30 raw features + Label)
    if variant_csv is not None and variant_csv.is_file():
        variant_df = pd.read_csv(variant_csv, low_memory=False)
        variant_missing = sorted((set(feature_order) | {"fraud_bool"}) - set(variant_df.columns))
        if variant_missing:
            raise ValueError(f"Variant CSV {variant_csv} lacks required columns: {variant_missing}")
        if "month" in variant_df.columns and variant_df["month"].isin(test_months).any():
            variant_df = variant_df.loc[variant_df["month"].isin(test_months)].reset_index(drop=True)
        variant_sample = stratified_sample(variant_df, variant_rows, "fraud_bool", seed)
        variant_out = format_serving_frame(variant_sample, feature_order)
        variant_path = output_dir / "drift_test_variant.csv"
        variant_out.to_csv(variant_path, index=False)
        summary["drift_test_variant.csv"] = {
            "source": variant_csv.name,
            "rows": len(variant_out),
            "cols": len(variant_out.columns),
            "fraud_rate": round(float((variant_out["Label"] == "Fraud").mean()), 6),
        }

    return summary


def prepare_ct_snapshot(input_csv: Path, output_dir: Path, schema_path: Path, seed: int) -> Path:
    schema = json.loads(schema_path.read_bytes())
    features = schema["feature_order"]
    source_sha = sha256(input_csv)
    frame = pd.read_csv(
        input_csv, usecols=[*features, "fraud_bool", "month"], low_memory=False,
        dtype=dict.fromkeys(schema["categorical_features"], "string"), keep_default_na=False,
    )
    months = pd.to_numeric(frame["month"], errors="coerce")
    labels = pd.to_numeric(frame["fraud_bool"], errors="coerce")
    if set(months) != set(range(8)) or not labels.isin([0, 1]).all():
        raise ValueError("BAF CT requires Base data with months 0–7 and binary fraud_bool labels.")
    frame["month"] = months.astype(int)
    frame["Label"] = labels.map(LABEL_TEXT)
    frame["sample_id"] = "baf:" + source_sha + ":" + frame.index.astype(str)

    validation, calibration = train_test_split(
        frame.loc[months.eq(4)], test_size=0.5, random_state=seed, stratify=labels.loc[months.eq(4)],
    )
    reference, holdout = train_test_split(
        frame.loc[months.eq(5)], test_size=0.5, random_state=seed, stratify=labels.loc[months.eq(5)],
    )
    return seal(
        output_dir,
        source={"dataset": "baf-base", "file": input_csv.name, "sha256": source_sha},
        partitions={
            "initial_train": frame.loc[months.lt(4)],
            "validation": validation,
            "calibration": calibration,
            "reference": reference,
            "historical_holdout": holdout,
            "replay": frame.loc[months.ge(6)].sort_values("month", kind="stable"),
        },
        schema_path=schema_path, seed=seed, recipe="baf-temporal-v1",
        metadata_columns=["month"], positive_label=LABEL_TEXT[1],
    )


def main(argv=None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input-csv", type=Path, default=DEFAULT_INPUT_CSV)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT_DIR)
    parser.add_argument("--schema-path", type=Path, default=DEFAULT_SCHEMA_PATH)
    parser.add_argument("--variant-csv", type=Path, default=DEFAULT_VARIANT_CSV)
    parser.add_argument("--no-variant", action="store_true")
    parser.add_argument("--reference-rows", type=int, default=50_000)
    parser.add_argument("--test-sample-rows", type=int, default=5_000)
    parser.add_argument("--test-rows", type=int, default=None)
    parser.add_argument("--variant-rows", type=int, default=10_000)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--ct-splits", action="store_true", help="Seal Base partitions for CT.")
    args = parser.parse_args(argv)

    if args.ct_splits:
        print(prepare_ct_snapshot(args.input_csv, args.output_dir, args.schema_path, args.seed))
        return

    summary = prepare_datasets(
        input_csv=args.input_csv,
        output_dir=args.output_dir,
        schema_path=args.schema_path,
        variant_csv=None if args.no_variant else args.variant_csv,
        reference_rows=args.reference_rows,
        test_sample_rows=args.test_sample_rows,
        test_rows=args.test_rows,
        variant_rows=args.variant_rows,
        seed=args.seed,
    )
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()

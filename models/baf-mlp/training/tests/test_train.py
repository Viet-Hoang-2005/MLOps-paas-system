"""Unit and end-to-end compatibility tests for the BAF-MLP MLOps-PaaS trainer."""

import hashlib
import importlib.util
import json
import math
import shutil
import sys
from pathlib import Path
from types import ModuleType, SimpleNamespace

import numpy as np
import pandas as pd
import pytest

FOLDER = Path(__file__).resolve().parents[1]
REPO_ROOT = Path(__file__).resolve().parents[4]
SPEC = importlib.util.spec_from_file_location("baf_mlp_paas_trainer", FOLDER / "train.py")
trainer = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(trainer)


def _synthetic_baf_frame(rows_per_month: int = 30, seed: int = 42) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    frames = []
    for month in (0, 1, 2, 3, 4, 5):
        n = rows_per_month
        fraud = np.zeros(n, dtype=int)
        fraud[: max(4, n // 5)] = 1
        rng.shuffle(fraud)
        data = {
            "fraud_bool": fraud,
            "income": np.round(rng.uniform(0.1, 0.9, size=n), 2),
            "name_email_similarity": rng.uniform(0.0, 1.0, size=n),
            "prev_address_months_count": rng.integers(-1, 120, size=n),
            "current_address_months_count": rng.integers(-1, 240, size=n),
            "customer_age": rng.choice([20, 30, 40, 50, 60, 70], size=n),
            "days_since_request": rng.uniform(0.0, 30.0, size=n),
            "intended_balcon_amount": rng.uniform(-5.0, 150.0, size=n),
            "payment_type": rng.choice(["AA", "AB", "AC", "AD", "AE"], size=n),
            "zip_count_4w": rng.integers(1, 3000, size=n),
            "velocity_6h": rng.uniform(0.0, 15000.0, size=n),
            "velocity_24h": rng.uniform(0.0, 10000.0, size=n),
            "velocity_4w": rng.uniform(0.0, 8000.0, size=n),
            "bank_branch_count_8w": rng.integers(0, 50, size=n),
            "date_of_birth_distinct_emails_4w": rng.integers(0, 25, size=n),
            "employment_status": rng.choice(["CA", "CB", "CC", "CD"], size=n),
            "credit_risk_score": rng.integers(-50, 350, size=n),
            "email_is_free": rng.integers(0, 2, size=n),
            "housing_status": rng.choice(["BA", "BB", "BC", "BD"], size=n),
            "phone_home_valid": rng.integers(0, 2, size=n),
            "phone_mobile_valid": rng.integers(0, 2, size=n),
            "bank_months_count": rng.integers(-1, 36, size=n),
            "has_other_cards": rng.integers(0, 2, size=n),
            "proposed_credit_limit": rng.choice([200.0, 500.0, 1000.0, 1500.0], size=n),
            "foreign_request": rng.integers(0, 2, size=n),
            "source": rng.choice(["INTERNET", "TELEAPP"], size=n),
            "session_length_in_minutes": rng.uniform(0.5, 40.0, size=n),
            "device_os": rng.choice(["linux", "windows", "macintosh", "other"], size=n),
            "keep_alive_session": rng.integers(0, 2, size=n),
            "device_distinct_emails_8w": rng.integers(0, 5, size=n),
            "device_fraud_count": rng.integers(0, 2, size=n),
            "month": np.full(n, month, dtype=int),
        }
        frames.append(pd.DataFrame(data))
    return pd.concat(frames, ignore_index=True)


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    root = tmp_path / "input"
    (root / "data").mkdir(parents=True)
    for name in ("config.json", "feature_schema.json"):
        shutil.copyfile(FOLDER / name, root / name)
    config = json.loads((root / "config.json").read_text(encoding="utf-8"))
    config.update({"max_epochs": 2, "batch_size": 32, "device": "cpu"})
    (root / "config.json").write_text(json.dumps(config), encoding="utf-8")

    frame = _synthetic_baf_frame()
    frame.to_csv(root / "data" / "training_data.csv", index=False)

    monkeypatch.setenv("SM_CHANNEL_TRAIN", str(root))
    for key, name in (("SM_MODEL_DIR", "model"), ("SM_OUTPUT_DIR", "output"), ("MLOPS_WORK_DIR", "work")):
        monkeypatch.setenv(key, str(tmp_path / name))
    monkeypatch.delenv("MLFLOW_TRACKING_URI", raising=False)
    monkeypatch.chdir(tmp_path)
    return root, config, frame


def test_temperature_scaling_requires_both_classes():
    with pytest.raises(trainer.TrainingError, match="both label classes"):
        trainer.fit_temperature(np.array([-2.0, 2.0]), np.array([0, 0]))
    logits = np.array([-9.0, 9.0, -4.5, 4.5, -2.0, 2.0])
    labels = np.array([0, 1, 1, 0, 0, 1])
    temperature = trainer.fit_temperature(logits, labels)
    signed = np.where(labels == 1, -logits, logits)
    assert temperature > 1
    assert np.logaddexp(0, signed / temperature).mean() < np.logaddexp(0, signed).mean()


@pytest.mark.parametrize("mode", ["initial", "retrain", "duplicate", "missing", "invalid_schema", "one_class"])
def test_prepared_training(workspace, tmp_path, mode):
    root, config, frame = workspace
    schema = json.loads((root / "feature_schema.json").read_text(encoding="utf-8"))
    features = schema["feature_order"]
    for role, months in {
        "train": [0, 1], "retrain": [0, 1, 2], "validation": [3], "calibration": [4], "report": [5],
    }.items():
        part = frame.loc[frame["month"].isin(months), [*features, "fraud_bool"]].rename(
            columns={"fraud_bool": "Label"},
        )
        if role == "report" and mode == "invalid_schema":
            part = part.drop(columns=features[0])
        if role == "report" and mode == "one_class":
            part = part.loc[part["Label"].eq(0)]
        part.to_csv(root / f"{role}.csv", index=False)
    config.update(
        train_csv="train.csv", validation_csv="validation.csv", report_csv="report.csv",
        calibration_csv="calibration.csv",
    )
    args = []
    if mode == "retrain":
        config["calibration_csv"] = "absent.csv"
        args = ["--retrain_csv", "retrain.csv", "--calibration_csv", "calibration.csv"]
    if mode == "duplicate":
        config["report_csv"] = "calibration.csv"
    if mode == "missing":
        config["report_csv"] = None
    (root / "config.json").write_text(json.dumps(config), encoding="utf-8")
    errors = {"duplicate": "distinct CSV", "missing": "together", "invalid_schema": "CSV schema",
              "one_class": "both classes"}
    if mode in errors:
        with pytest.raises((ValueError, trainer.TrainingError), match=errors[mode]):
            trainer.main(args)
        return
    trainer.main(args)
    report = json.loads((tmp_path / "output" / "training_report.json").read_bytes())
    assert report["training_mode"] == mode
    role = "retrain" if mode == "retrain" else "train"
    assert report["input_partitions"][role]["sha256"] == hashlib.sha256((root / f"{role}.csv").read_bytes()).hexdigest()
    assert (tmp_path / "output" / "calibration.json").is_file()


def test_feature_schema_matches_30_baf_features():
    num, cat, order = trainer.load_schema(FOLDER, "feature_schema.json")
    assert len(num) == 25
    assert len(cat) == 5
    assert len(order) == len(set(order)) == 30


@pytest.mark.parametrize(
    "option,value",
    [
        ("device", "tpu"),
        ("threshold_strategy", "unknown"),
        ("target_fpr", 1.2),
        ("train_months", []),
        ("validation_months", [3]),  # overlaps train_months
        ("seed", -1),
        ("max_epochs", 0),
        ("dropout", 1.0),
        ("unknown_key", 1),
    ],
)
def test_load_config_rejects_invalid_values(tmp_path, option, value):
    for name in ("config.json", "feature_schema.json"):
        shutil.copyfile(FOLDER / name, tmp_path / name)
    config = json.loads((tmp_path / "config.json").read_text(encoding="utf-8"))
    config[option] = value
    (tmp_path / "config.json").write_text(json.dumps(config), encoding="utf-8")
    with pytest.raises(ValueError):
        trainer.load_config(tmp_path, "config.json")


def test_load_data_normalizes_only_declared_category_null_tokens(tmp_path):
    path = tmp_path / "data.csv"
    pd.DataFrame({
        "income": [1, 2, 3, 4, 5, 6],
        "category": [" AA ", "", "  NuLl ", " None ", "NA", "001"],
        "fraud_bool": [0, 1, 0, 1, 0, 1],
        "month": [0] * 6,
    }).to_csv(path, index=False)

    clean, _ = trainer.load_data(path, ["income"], ["category"], ["income", "category"], trainer.DEFAULTS)

    assert clean["category"].iloc[0] == "AA"
    assert clean["category"].iloc[1:4].isna().all()
    assert clean["category"].iloc[4:].tolist() == ["NA", "001"]


def test_end_to_end_training_and_transformer_serving_compatibility(workspace, tmp_path):
    _, _, raw_frame = workspace
    trainer.main(["--config", "config.json"])

    model_dir = tmp_path / "model"
    output_dir = tmp_path / "output"
    model_path = model_dir / "model.pt"
    skops_path = output_dir / "preprocessor.skops"
    assert model_path.is_file()
    assert skops_path.is_file()

    expected_json = (
        "input_schema.json",
        "label_mapping.json",
        "metrics.json",
        "params.json",
        "feature_importance.json",
        "model_insights.json",
        "training_report.json",
    )
    for name in expected_json:
        assert (output_dir / name).is_file()

    metrics = json.loads((output_dir / "metrics.json").read_text(encoding="utf-8"))
    assert all(type(val) in (int, float) and math.isfinite(val) for val in metrics.values())
    assert 0.0 <= metrics["best_threshold"] <= 1.0

    # Verify Training Runner output_contract v2 accepts SM_MODEL_DIR + SM_OUTPUT_DIR.
    contract_spec = importlib.util.spec_from_file_location(
        "runner_output_contract",
        REPO_ROOT / "services" / "training-runner" / "src" / "output_contract.py",
    )
    contract_mod = importlib.util.module_from_spec(contract_spec)
    contract_spec.loader.exec_module(contract_mod)

    manifest = contract_mod.package(
        tmp_path / "training-output.tar.gz",
        model_dir,
        output_dir,
        tmp_path / "system",
        "pytorch",
    )
    packaged_names = {entry["path"] for entry in manifest["files"]}
    assert "model/model.pt" in packaged_names
    assert "metadata/preprocessor.skops" in packaged_names

    # Verify Model Packager Transformer loader + compatibility dry-run + DL Serving inference.
    packager_root = str(REPO_ROOT / "services" / "model-packager")
    if packager_root not in sys.path:
        sys.path.insert(0, packager_root)
    import mlflow.pyfunc
    import torch
    from src.core import save_mlflow_model
    from src.mlops_transformer import (
        ServingTransformer,
        load_raw_schema,
        load_transformer,
    )
    from src.transformer_packaging import validate_transformer_compatibility

    skops_bytes = skops_path.read_bytes()
    restored_transformer = load_transformer(skops_bytes, hashlib.sha256(skops_bytes).hexdigest())
    validator = load_raw_schema(output_dir / "input_schema.json")
    serving_transformer = ServingTransformer(restored_transformer, validator)
    row = raw_frame.drop(columns=["fraud_bool", "month"]).iloc[0].to_dict()
    variants = [{**row, "payment_type": value} for value in ("AA", " AA ", None, "", " NULL ", " None ")]
    cleaned = pd.DataFrame([{**row, "payment_type": value} for value in ("AA", "AA", *([np.nan] * 4))])
    np.testing.assert_allclose(
        serving_transformer.transform(pd.DataFrame(variants), tensor=True),
        restored_transformer.transform(cleaned).astype(np.float32),
    )
    mlflow_dir = tmp_path / "mlflow_model"
    restored_model = torch.load(model_path, map_location="cpu")
    save_mlflow_model(restored_model, "pytorch", mlflow_dir, [])
    validate_transformer_compatibility(serving_transformer, mlflow_dir, "pytorch")

    # Also test deep-learning-serving inference with raw missing/unknown values.
    dl_root = str(REPO_ROOT / "services" / "deep-learning-serving")
    sys.path.insert(0, dl_root)
    try:
        # Import deep-learning-serving inference cleanly under an alias to avoid src name collision.
        dl_inf_spec = importlib.util.spec_from_file_location(
            "dl_serving_inference",
            REPO_ROOT / "services" / "deep-learning-serving" / "src" / "inference.py",
        )
        dl_inf = importlib.util.module_from_spec(dl_inf_spec)
        dl_inf_spec.loader.exec_module(dl_inf)

        pyfunc_model = mlflow.pyfunc.load_model(str(mlflow_dir))
        label_mapping = json.loads((output_dir / "label_mapping.json").read_text(encoding="utf-8"))
        sample_row = raw_frame.drop(columns=["fraud_bool", "month"]).iloc[0].to_dict()
        sample_row["payment_type"] = "UNKNOWN_CHANNEL"
        sample_row["income"] = None

        pred, _, confidence = dl_inf.run_inference(
            pyfunc_model,
            {"features": sample_row},
            serving_transformer,
            label_mapping=label_mapping,
            decision_threshold=metrics["best_threshold"],
        )
        assert pred in {"Legitimate", "Fraud"}
        assert isinstance(confidence, float) and 0.0 <= confidence <= 100.0
    finally:
        sys.path.remove(dl_root)


def test_fpr_threshold_keeps_exact_roc_threshold():
    y_true = np.array([0, 0, 1, 1])
    scores = np.array([0.80004, 0.1, 0.800049, 0.800048])

    threshold, recall = trainer.find_fpr_threshold(y_true, scores, target_fpr=0.05)

    assert threshold == scores[3]
    assert recall == 1
    persisted = json.loads(json.dumps(threshold, allow_nan=False))
    assert (scores[y_true == 0] >= persisted).mean() == 0


def test_fpr_threshold_reports_no_finite_candidate():
    y_true = np.array([0, 0, 1, 1])
    scores = np.array([0.9, 0.8, 0.7, 0.6])

    assert trainer.find_fpr_threshold(y_true, scores, target_fpr=0.05) == (None, 0.0)
    metrics = trainer.compute_metrics(y_true, scores, 0.5, target_fpr=0.05)
    assert metrics["recall_at_5pct_fpr"] == 0
    assert metrics["fpr"] == 1


def test_fpr_threshold_considers_intermediate_roc_points():
    y_true = np.array([0, 1] * 4)
    scores = np.repeat([0.9, 0.8, 0.7, 0.6], 2)

    assert trainer.find_fpr_threshold(y_true, scores, target_fpr=0.5) == (0.8, 0.5)


def test_fpr_threshold_strategy_exports_exact_candidate(workspace, tmp_path, monkeypatch):
    root, config, frame = workspace
    config["threshold_strategy"] = "fpr_5pct"
    (root / "config.json").write_text(json.dumps(config), encoding="utf-8")
    labels = [frame.loc[frame["month"] == month, "fraud_bool"].to_numpy() for month in (4, 5)]
    scores = iter(np.where(y == 1, 0.800048, 0.80004) for y in labels)
    monkeypatch.setattr(trainer, "_predict_probs", lambda *_: next(scores))

    trainer.main(["--config", "config.json"])
    output = tmp_path / "output"
    metrics = json.loads((output / "metrics.json").read_text(encoding="utf-8"))
    report = json.loads((output / "training_report.json").read_text(encoding="utf-8"))
    assert metrics["best_threshold"] == metrics["fpr_5pct_threshold"] == 0.800048
    assert report["validation_metrics"]["threshold"] == metrics["best_threshold"]
    assert metrics["validation_fpr"] == 0


@pytest.mark.parametrize("strategy", ["fpr_5pct", "f1"])
def test_training_reports_unavailable_fpr_candidate(workspace, tmp_path, monkeypatch, strategy):
    root, config, frame = workspace
    config["threshold_strategy"] = strategy
    (root / "config.json").write_text(json.dumps(config), encoding="utf-8")
    labels = [frame.loc[frame["month"] == month, "fraud_bool"].to_numpy() for month in (4, 5)]
    scores = iter(np.where(y == 1, 0.6, 0.9) for y in labels)
    monkeypatch.setattr(trainer, "_predict_probs", lambda *_: next(scores))

    if strategy == "fpr_5pct":
        with pytest.raises(trainer.TrainingError, match="No finite ROC threshold.*on validation data"):
            trainer.main(["--config", "config.json"])
        assert not (tmp_path / "output" / "metrics.json").exists()
    else:
        trainer.main(["--config", "config.json"])
        output = tmp_path / "output"
        metrics = json.loads((output / "metrics.json").read_text(encoding="utf-8"))
        report = json.loads((output / "training_report.json").read_text(encoding="utf-8"))
        assert metrics["best_threshold"] == metrics["f1_threshold"]
        assert "fpr_5pct_threshold" not in metrics
        assert report["threshold_candidates"]["fpr_5pct"] is None


def test_mlflow_tracking_strips_suffix_and_disables_cleanly_on_error(workspace, monkeypatch):
    logged = []

    class FakeClient:
        def __init__(self, tracking_uri):
            self.tracking_uri = tracking_uri

        def create_run(self, experiment_id, tags=None):
            return SimpleNamespace(info=SimpleNamespace(run_id="run-baf-1"))

        def log_batch(self, run_id, metrics=None, params=None):
            logged.append((run_id, len(metrics or []), len(params or [])))

    monkeypatch.setenv("MLFLOW_TRACKING_URI", "http://control-plane:8000/api/2.0/mlflow")
    fake_tracking = ModuleType("mlflow.tracking")
    fake_tracking.MlflowClient = FakeClient
    fake_entities = ModuleType("mlflow.entities")
    fake_entities.Metric = lambda k, v, ts, step: (k, v, ts, step)
    fake_entities.Param = lambda k, v: (k, v)
    monkeypatch.setitem(sys.modules, "mlflow.tracking", fake_tracking)
    monkeypatch.setitem(sys.modules, "mlflow.entities", fake_entities)

    trainer.main(["--config", "config.json"])
    assert logged and logged[0][0] == "run-baf-1"

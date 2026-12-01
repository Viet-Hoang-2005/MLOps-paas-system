import json
import runpy
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from skops.io import load

TRAINER = Path(__file__).resolve().parents[1] / "train.py"
CONTRACT = TRAINER.parents[2] / "artifacts" / "data_contract.json"


def test_workspace_outputs_predictor_transformer_and_raw_schema(tmp_path, monkeypatch):
    input_dir, model_dir, output_dir, work_dir = (
        tmp_path / name for name in ("input", "model", "output", "work")
    )
    for directory in (input_dir / "data", model_dir, output_dir, work_dir):
        directory.mkdir(parents=True)
    contract = json.loads(CONTRACT.read_text())
    features = contract["feature_order"]
    categorical = set(contract["categorical_features"])
    records = [
        {
            **{name: ("A" if row % 3 else "B") if name in categorical else float(row + i)
               for i, name in enumerate(features)},
            "month": month,
            "fraud_bool": int(row % 7 == 0),
        }
        for month in range(8)
        for row in range(16)
    ]
    frame = pd.DataFrame(records)
    frame.iloc[:64].to_csv(input_dir / "data/Base-001.csv", index=False)
    frame.iloc[64:].to_csv(input_dir / "data/Base-002.csv", index=False)
    (input_dir / "config.json").write_text(json.dumps({"epochs": 1, "device": "cpu", "batch_size": 32}))
    for variable, value in (
        ("SM_CHANNEL_TRAIN", input_dir), ("SM_MODEL_DIR", model_dir),
        ("SM_OUTPUT_DIR", output_dir), ("MLOPS_WORK_DIR", work_dir),
    ):
        monkeypatch.setenv(variable, str(value))
    monkeypatch.setattr(sys, "argv", [str(TRAINER)])
    runpy.run_path(str(TRAINER), run_name="__main__")

    schema = json.loads((output_dir / "input_schema.json").read_text())
    assert schema["required"] == features
    assert json.loads((output_dir / "metrics.json").read_text())["pr_auc"] >= 0
    splits = json.loads((output_dir / "split_manifest.json").read_text())
    assert splits["train_samples"] == 64
    assert splits["validation_months"] == [4]
    assert splits["reference_months"] == [5]
    assert splits["excluded_continuous_training_months"] == [6, 7]

    model = torch.load(model_dir / "model.pt", map_location="cpu", weights_only=False).eval()
    transformer = load(output_dir / "preprocessor.skops", trusted=["numpy.dtype"])
    batch = transformer.transform(frame.loc[frame["month"] == 6, features]).astype(np.float32)
    with torch.inference_mode():
        logits = model(torch.from_numpy(batch))
    assert logits.shape == (16, 1)
    assert torch.isfinite(logits).all()

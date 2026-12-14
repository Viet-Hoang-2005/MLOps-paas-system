"""Prepare approved CT inputs and generate deterministic Champion smoke samples."""

import argparse
import json
import shutil
from pathlib import Path

from models.dataset_snapshot import sha256
from replay.ct_baseline import export_baseline
from replay.rq1.contracts import design_and_lock, read_manifest

MODELS = {"diabetes-logreg": "diabetes", "baf-mlp": "baf"}
PARTITIONS = ("initial_train", "validation", "calibration", "reference", "historical_holdout")
ROOT = Path(__file__).resolve().parents[2]


def prepare(model, data, output):
    _, lock = design_and_lock()
    locked = lock["models"][model]
    champion = data / "pilot-1.3" / "champions" / model
    pilot = data / "pilot-1.3" / "v2" / "pilot" / model
    snapshot = data / "pilot-1.3" / "custodian" / MODELS[model] / locked["snapshot_id"]
    public = data / "rq1-2a-final" / "pilot-public"
    index = json.loads((public / f"index-{model}-pilot-all-1701.json").read_bytes())
    episode = f"{model}/1701/S0/base"
    entry = next(item for item in index["episodes"] if item["episode"] == episode and item["status"] == "READY")
    manifest_path = next(
        path for path in public.rglob("manifest.json")
        if json.loads(path.read_bytes()).get("sha256") == entry["manifest_sha256"]
    )
    manifest = read_manifest(manifest_path.parent)
    if manifest["policy"]["champion"] != locked["champion"]:
        raise ValueError("Unexpected Champion in Pilot episode.")
    schema = champion / "feature_schema.json"
    if sha256(schema) != locked["champion"]["feature_schema_sha256"]:
        raise ValueError("Unexpected Champion feature schema.")

    output.mkdir(parents=True, exist_ok=False)
    export_baseline(pilot, champion, output / "baseline")
    (output / "snapshot").mkdir()
    (output / "recipe").mkdir()
    for name in ("manifest.json", *(f"{part}.csv" for part in PARTITIONS)):
        shutil.copyfile(snapshot / name, output / "snapshot" / name)
    for name in ("train.py", "config.json", "requirements.txt"):
        shutil.copyfile(ROOT / "models" / model / "training" / name, output / "recipe" / name)
    shutil.copyfile(schema, output / "recipe" / schema.name)

    import pandas as pd

    samples = pd.read_csv(manifest_path.parent / "samples.csv")
    threshold = locked["champion"]["decision_threshold"]
    chosen = pd.concat([
        samples[samples["probability"] < threshold].head(10),
        samples[samples["probability"] >= threshold].head(10),
    ])
    if chosen.empty:
        raise ValueError("No smoke samples.")
    chosen.to_csv(output / "smoke.csv", index=False)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("model", choices=MODELS)
    cli.add_argument("data", type=Path)
    cli.add_argument("output", type=Path)
    args = cli.parse_args()
    prepare(args.model, args.data, args.output)

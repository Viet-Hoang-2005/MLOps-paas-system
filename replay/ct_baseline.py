"""Export trusted Pilot Reference/Calibration scores for configure_ct."""

import argparse
import json
import shutil
from pathlib import Path

from models.dataset_snapshot import sha256
from replay.pilot_champion import score_champion
from replay.pilot_data import PILOT_FILES, read_csv, verify_bundle, write_json


def export_baseline(pilot, champion, output):
    manifest = verify_bundle(pilot, "pilot", PILOT_FILES)
    schema = json.loads((pilot / "feature_schema.json").read_bytes())
    features = schema["feature_order"]
    frames = {
        role: read_csv(pilot / f"{role}.csv") for role in ("calibration", "reference")
    }
    scores, mapping, identity = score_champion(
        manifest["model"], champion, manifest, frames
    )
    output.mkdir(exist_ok=False, parents=True)
    reference = frames["reference"][features].copy()
    reference["prediction"] = [
        mapping["1" if value >= identity["decision_threshold"] else "0"]
        for value in scores["reference"]
    ]
    reference.to_csv(output / "reference.csv", index=False)
    calibration = (
        frames["calibration"].loc[:, ["Label"]].rename(columns={"Label": "label"})
    )
    calibration["label"] = calibration["label"].map({mapping["0"]: 0, mapping["1"]: 1})
    if calibration["label"].isna().any():
        raise ValueError("Calibration labels differ from the Champion class mapping.")
    calibration["probability"] = scores["calibration"]
    calibration[["probability", "label"]].to_csv(
        output / "calibration.csv", index=False
    )
    shutil.copyfile(champion / "label_mapping.json", output / "label_mapping.json")
    write_json(
        output / "manifest.json",
        {
            "snapshot_id": manifest["snapshot_id"],
            "champion": identity,
            "class_mapping": mapping,
            "features": features,
            "reference_sha256": sha256(output / "reference.csv"),
            "calibration_sha256": sha256(output / "calibration.csv"),
        },
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("pilot", "champion", "output"):
        parser.add_argument(name, type=Path)
    arguments = parser.parse_args()
    export_baseline(arguments.pilot, arguments.champion, arguments.output)

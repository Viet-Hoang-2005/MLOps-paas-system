"""Split the verified Bank Marketing CSV into the six partitions of the P0 dataset contract.

Order rule: the file is ordered by date (May 2008 to November 2010) but carries no year, so the row index
is both `sample_id` (0-based, hashed as a string) and the event order. Row i goes to a split by
`stable_hash(445, "split", str(i)) % 100`,
the same function the platform uses (`services/control-plane/src/ct_statistics.py`):
train 0-40, validation 40-50, calibration 50-60, reference 60-70, historical_holdout 70-80, replay 80-100.
`duration` is dropped (known only after the call). Output CSVs are comma separated with the 19 features and `y`;
holdout and replay also keep `row_id`.

    python models/bank-marketing-hgb/scripts/prepare_bank_marketing.py
"""

import argparse
import csv
import hashlib
import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
BASE = ROOT / "data" / "third-model" / "bank-marketing"
SCHEMA = json.loads((Path(__file__).resolve().parents[1] / "feature_schema.json").read_text(encoding="utf-8"))
SEED = 445
SPLITS = (
    ("train", 0, 40),
    ("validation", 40, 50),
    ("calibration", 50, 60),
    ("reference", 60, 70),
    ("historical_holdout", 70, 80),
    ("replay", 80, 100),
)
KEEP_ROW_ID = {"historical_holdout", "replay"}

_spec = importlib.util.spec_from_file_location("ct_statistics", ROOT / "services/control-plane/src/ct_statistics.py")
_ct = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_ct)


def split_of(row_index):
    bucket = _ct.stable_hash(SEED, "split", str(row_index)) % 100
    return next(name for name, low, high in SPLITS if low <= bucket < high)


def write_all(source: Path, output: Path) -> dict:
    output.mkdir(parents=True, exist_ok=True)
    features = SCHEMA["feature_order"]
    files, writers = {}, {}
    for name, _, _ in SPLITS:
        files[name] = (output / f"{name}.csv").open("w", encoding="utf-8", newline="")
        writers[name] = csv.writer(files[name], lineterminator="\n")
        writers[name].writerow((["row_id"] if name in KEEP_ROW_ID else []) + features + ["y"])
    counts = {name: [0, 0] for name, _, _ in SPLITS}
    try:
        with source.open(encoding="utf-8", newline="") as stream:
            for index, row in enumerate(csv.DictReader(stream, delimiter=";")):
                name = split_of(index)
                counts[name][0] += 1
                counts[name][1] += row["y"] == "yes"
                writers[name].writerow(
                    ([index] if name in KEEP_ROW_ID else []) + [row[column] for column in features] + [row["y"]]
                )
    finally:
        for stream in files.values():
            stream.close()
    manifest = {
        name: {
            "rows": rows,
            "positive": positive,
            "sha256": hashlib.sha256((output / f"{name}.csv").read_bytes()).hexdigest(),
        }
        for name, (rows, positive) in counts.items()
    }
    (output / "feature_schema.json").write_text(json.dumps(SCHEMA, indent=2) + "\n", encoding="utf-8")
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", type=Path, default=BASE / "bank-additional-full.csv")
    parser.add_argument("--output", type=Path, default=BASE / "prepared")
    arguments = parser.parse_args()
    print(json.dumps(write_all(arguments.source, arguments.output), indent=2))

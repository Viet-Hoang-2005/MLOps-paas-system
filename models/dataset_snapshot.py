"""Seal and verify offline CT input datasets, and assemble an authorized retrain CSV."""

import argparse
import hashlib
import json
import tempfile
from pathlib import Path

import pandas as pd

ROLES = ("initial_train", "validation", "calibration", "reference", "historical_holdout", "replay")
RETRAIN_INPUTS = ("initial_train.csv", "replay_features.csv", "replay.metadata.csv")


def sha256(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def canonical_json(value: object) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf-8")


def snapshot_manifest(bundle: Path) -> dict:
    raw = (bundle / "manifest.json").read_bytes()
    manifest = json.loads(raw)
    if (
        not isinstance(manifest, dict)
        or manifest.get("version") != 1
        or canonical_json(manifest) != raw
        or hashlib.sha256(raw).hexdigest() != bundle.name
    ):
        raise ValueError("Manifest does not match the snapshot ID or format.")
    return manifest


def verify_payload(bundle: Path, manifest: dict, name: str) -> Path:
    path = bundle / name
    if path.name != name or path.is_symlink() or not path.is_file():
        raise ValueError(f"Invalid snapshot payload path: {name}")
    entry = manifest["files"].get(name)
    if not entry or sha256(path) != entry["sha256"]:
        raise ValueError(f"Snapshot checksum mismatch: {name}")
    return path


def verify(bundle: Path) -> dict:
    manifest = snapshot_manifest(bundle)
    if {p.name for p in bundle.iterdir()} != {"manifest.json", *manifest["files"]}:
        raise ValueError("Snapshot files differ from manifest.")
    for name in manifest["files"]:
        verify_payload(bundle, manifest, name)
    return manifest


def seal(
    output_dir: Path,
    *,
    source: dict[str, str],
    partitions: dict[str, pd.DataFrame],
    schema_path: Path,
    seed: int,
    recipe: str,
    metadata_columns: list[str],
    positive_label: str,
) -> Path:
    """Publish a new snapshot only after every partition and payload is available."""
    schema_bytes = schema_path.read_bytes()
    schema = json.loads(schema_bytes)
    schema_digest = hashlib.sha256(schema_bytes).hexdigest()
    features = schema["feature_order"]
    if (
        len(set(features)) != len(features)
        or set(features) & {"Label", "sample_id", *metadata_columns}
        or set(partitions) != set(ROLES)
    ):
        raise ValueError("Invalid snapshot schema or partition roles.")
    columns = [*features, "Label"]
    output_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output_dir) as tmp:
        staging = Path(tmp) / "payload"
        staging.mkdir()
        (staging / "feature_schema.json").write_bytes(schema_bytes)
        files = {"feature_schema.json": {"sha256": schema_digest}}
        splits = {}
        seen = set()
        groups = set()

        def write(name: str, frame: pd.DataFrame) -> None:
            path = staging / name
            frame.to_csv(path, index=False, lineterminator="\n")
            files[name] = {"sha256": sha256(path), "rows": len(frame)}

        for role in ROLES:
            frame = partitions[role]
            ids = set(frame["sample_id"])
            label_counts = frame["Label"].value_counts(dropna=False)
            if seen & ids or len(ids) != len(frame) or frame["sample_id"].isna().any():
                raise ValueError(f"Duplicate or missing sample ID in {role}.")
            if len(label_counts) != 2 or frame["Label"].isna().any() or positive_label not in label_counts:
                raise ValueError(f"{role} must contain both labeled classes.")
            seen.update(ids)
            if "patient_nbr" in metadata_columns:
                patients = set(frame["patient_nbr"])
                if frame["patient_nbr"].isna().any() or "" in patients or groups & patients:
                    raise ValueError(f"Missing or overlapping patient IDs in {role}.")
                groups.update(patients)
            splits[role] = {"rows": len(frame), "positive_rows": int(label_counts[positive_label])}
            row_metadata = frame[["sample_id", *metadata_columns]].copy()
            if role == "replay":
                row_metadata["episode"] = recipe + "-base"
                row_metadata["order"] = range(len(frame))
                write("replay_features.csv", frame[["sample_id", *features]])
                write("replay_labels.csv", frame[["sample_id", "Label"]])
            else:
                write(f"{role}.csv", frame[columns])
            write(f"{role}.metadata.csv", row_metadata)

        manifest = {
            "version": 1, "source": source, "seed": seed, "recipe": recipe,
            "schema": schema, "schema_sha256": schema_digest, "positive_label": positive_label,
            "files": files, "partitions": splits,
        }
        raw = canonical_json(manifest)
        (staging / "manifest.json").write_bytes(raw)
        bundle = output_dir / hashlib.sha256(raw).hexdigest()
        try:
            if not bundle.exists():
                staging.rename(bundle)
        except OSError:
            if not bundle.is_dir():
                raise
        verify(bundle)
    return bundle


def assemble_retrain(bundle: Path, released_labels: Path, output: Path) -> int:
    """Use only the supplied quota-approved labels. The evaluator label file stays private."""
    manifest = snapshot_manifest(bundle)
    train_path, replay_path, metadata_path = [verify_payload(bundle, manifest, name) for name in RETRAIN_INPUTS]
    labels = pd.read_csv(released_labels, dtype=str, keep_default_na=False)
    if list(labels.columns) != ["sample_id", "pool", "Label"] or labels.empty:
        raise ValueError("Released labels must contain sample_id,pool,Label and at least one sample.")
    if not labels["pool"].eq("train").all() or labels["sample_id"].duplicated().any():
        raise ValueError("Released sample IDs must be unique and belong to the train pool.")
    initial = pd.read_csv(train_path, dtype=str, keep_default_na=False)
    replay_metadata = pd.read_csv(metadata_path, dtype=str, keep_default_na=False)
    replay_ids = set(replay_metadata["sample_id"])
    if not set(labels["sample_id"]).issubset(replay_ids) or not labels["Label"].isin(initial["Label"].unique()).all():
        raise ValueError("Released labels contain an unknown replay ID or invalid label.")
    replay_features = pd.read_csv(replay_path, dtype=str, keep_default_na=False)
    batch = replay_features.merge(
        labels[["sample_id", "Label"]], how="inner", on="sample_id", validate="one_to_one",
    )
    if len(batch) != len(labels):
        raise ValueError("Replay features are missing for a released sample.")
    assembled = pd.concat([initial, batch[initial.columns]], ignore_index=True)
    assembled.to_csv(output, index=False, lineterminator="\n", mode="x")
    return len(assembled)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("verify").add_argument("bundle", type=Path)
    retrain = commands.add_parser("retrain")
    retrain.add_argument("bundle", type=Path)
    retrain.add_argument("released_labels", type=Path)
    retrain.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.command == "verify":
        print(json.dumps(verify(args.bundle)["partitions"], indent=2))
    else:
        print(f"Wrote {assemble_retrain(args.bundle, args.released_labels, args.output)} rows to {args.output}")


if __name__ == "__main__":
    main()

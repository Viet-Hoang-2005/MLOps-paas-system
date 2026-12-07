"""Custodian split and verified Pilot inputs."""

import hashlib
import json
import os
import tempfile
from itertools import combinations
from pathlib import Path

import pandas as pd

from models.dataset_snapshot import (
    canonical_json,
    sha256,
    snapshot_manifest,
    verify_payload,
)

PILOT_FILES = (
    "replay_features.csv", "replay.metadata.csv", "replay_labels.csv",
    "calibration.csv", "reference.csv", "feature_schema.json",
)
BENCHMARK_FILES = ("replay_features.csv", "replay.metadata.csv", "replay_labels.csv")


def json_digest(value: object) -> str:
    return hashlib.sha256(canonical_json(value)).hexdigest()


def stable_hash(seed: int, domain: str, key: str) -> int:
    return int.from_bytes(hashlib.sha256(canonical_json([seed, domain, key])).digest()[:8], "big")


def write_json(path: Path, value: object) -> None:
    """Publish complete artifacts and refuse to replace different content."""
    raw = canonical_json(value)
    path.parent.mkdir(parents=True, exist_ok=True)
    # A hard link keeps the original file's ACL on NTFS. Stage the file directly
    # in the destination directory so it inherits the intended Windows ACL.
    fd, filename = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    candidate = Path(filename)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(raw)
        try:
            path.hardlink_to(candidate)
        except FileExistsError:
            if path.read_bytes() != raw:
                raise ValueError(f"Refusing to replace an existing artifact: {path}") from None
    finally:
        candidate.unlink()


def read_csv(path: Path) -> pd.DataFrame:
    return pd.read_csv(path, dtype=str, keep_default_na=False)


def check_ids(frame: pd.DataFrame, expected: set[str] | None = None) -> None:
    ids = frame["sample_id"]
    if ids.eq("").any() or ids.duplicated().any() or (expected is not None and set(ids) != expected):
        raise ValueError("Replay files must have matching, unique, nonempty sample IDs.")


def select_members(metadata: pd.DataFrame, model: str, design: dict) -> pd.Series:
    seed, percent = design["split_seed"], design["pilot_percent"]
    if model == "baf-mlp":
        selected = set()
        for _, month in metadata.groupby("month"):
            ids = sorted(month["sample_id"], key=lambda key: (stable_hash(seed, "split", key), key))
            selected.update(ids[:len(ids) * percent // 100])
        return metadata["sample_id"].isin(selected)
    if metadata["patient_nbr"].eq("").any():
        raise ValueError("Diabetes replay requires nonempty patient IDs.")
    patients = sorted(set(metadata["patient_nbr"]), key=lambda key: (stable_hash(seed, "split", key), key))
    return metadata["patient_nbr"].isin(patients[:len(patients) * percent // 100])


def verify_bundle(directory: Path, scope: str, names: tuple[str, ...]) -> dict:
    manifest = json.loads((directory / "manifest.json").read_bytes())
    if (
        not isinstance(manifest, dict) or manifest.get("version") != 1 or manifest.get("scope") != scope
        or set(manifest.get("files", {})) != set(names)
        or {p.name for p in directory.iterdir()} != {"manifest.json", *names}
    ):
        raise ValueError(f"Expected an isolated {scope} bundle.")
    for name in names:
        verify_payload(directory, manifest, name)
    return manifest


def publish_bundle(directory: Path, manifest: dict, frames: dict, copies: dict) -> None:
    directory.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=directory.parent) as tmp:
        staging = Path(tmp) / "bundle"
        staging.mkdir()
        for name, frame in frames.items():
            frame.to_csv(staging / name, index=False, lineterminator="\n")
        for name, source in copies.items():
            (staging / name).write_bytes(source.read_bytes())
        manifest["files"] = {p.name: {"sha256": sha256(p)} for p in staging.iterdir()}
        raw = canonical_json(manifest)
        (staging / "manifest.json").write_bytes(raw)
        try:
            if not directory.exists():
                staging.rename(directory)
        except OSError:
            if not directory.is_dir():
                raise
        if (directory / "manifest.json").read_bytes() != raw:
            raise ValueError(f"Existing bundle differs: {directory}")
        verify_bundle(directory, manifest["scope"], tuple(manifest["files"]))


def prepare(model: str, snapshot: Path, pilot: Path, benchmark: Path, design: dict) -> dict:
    snapshot, pilot, benchmark = (path.resolve() for path in (snapshot, pilot, benchmark))
    if any(a.is_relative_to(b) or b.is_relative_to(a) for a, b in combinations((snapshot, pilot, benchmark), 2)):
        raise ValueError("Snapshot, Pilot and restricted benchmark must use separate directories.")
    source = snapshot_manifest(snapshot)
    if source["source"]["dataset"] != design["models"][model]["dataset"]:
        raise ValueError("Snapshot dataset does not match the selected model.")
    paths = {name: verify_payload(snapshot, source, name) for name in PILOT_FILES}
    metadata = read_csv(paths["replay.metadata.csv"]).assign(order=lambda frame: frame["order"].astype(int))
    metadata = metadata.sort_values("order")
    if metadata["order"].tolist() != list(range(len(metadata))):
        raise ValueError("Replay must have a contiguous source order.")
    if model == "baf-mlp" and set(metadata["month"]) != {"6", "7"}:
        raise ValueError("BAF replay must contain months 6 and 7.")
    frames = {name: read_csv(paths[name]) for name in BENCHMARK_FILES}
    frames["replay.metadata.csv"] = metadata
    expected = set(metadata["sample_id"])
    for frame in frames.values():
        check_ids(frame, expected)
    flags = select_members(metadata, model, design)
    pilot_ids = set(metadata.loc[flags, "sample_id"])
    benchmark_ids = expected - pilot_ids
    if not pilot_ids or not benchmark_ids:
        raise ValueError("Both Pilot and benchmark must contain samples.")

    shared = {
        "version": 1, "model": model, "snapshot_id": snapshot.name, "design_sha256": json_digest(design),
        "split": {scope: {"rows": len(ids), "membership_sha256": json_digest(sorted(ids))}
                  for scope, ids in (("pilot", pilot_ids), ("benchmark", benchmark_ids))},
    }
    for directory, scope, ids in ((benchmark, "benchmark", benchmark_ids), (pilot, "pilot", pilot_ids)):
        subsets = {
            name: frame.set_index("sample_id").loc[metadata.loc[metadata["sample_id"].isin(ids), "sample_id"]].reset_index()
            for name, frame in frames.items()
        }
        manifest = {**shared, "scope": scope}
        copies = {}
        if scope == "pilot":
            manifest["partitions"] = {
                role: {
                    "rows": info["rows"],
                    "positive_rows": info["positive_rows"] if role in {
                        "initial_train", "validation", "calibration", "reference",
                    } else None,
                    **({"sha256": source["files"][f"{role}.csv"]["sha256"]} if role in {
                        "initial_train", "validation", "calibration", "reference",
                    } else {}),
                }
                for role, info in source["partitions"].items()
            }
            manifest["positive_label"] = source["positive_label"]
            copies = {name: paths[name] for name in set(PILOT_FILES) - set(BENCHMARK_FILES)}
        publish_bundle(directory, manifest, subsets, copies)
    return shared

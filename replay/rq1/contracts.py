"""Versioned design, bundle validation and clock helpers shared by the runner and Evaluator."""

import json
import shutil
from datetime import datetime, timedelta
from pathlib import Path
from uuid import uuid4

from models.dataset_snapshot import canonical_json, sha256
from replay.ct_core import pool_and_rank, stable_hash
from replay.pilot_data import json_digest
from replay.pilot_simulation import POOLS

ROOT = Path(__file__).resolve().parents[1]
POLICIES = ("B0", "B1", "B2", "B2-ATC", "B3", "B4", "B5")
PUBLIC_FILES = {"samples.csv", "reference.csv"}
PRIVATE_FILES = {"labels.csv"}


def design_and_lock():
    design = json.loads((ROOT / "rq1-design-v1.json").read_bytes())
    lock = json.loads((ROOT / "pilot-config.lock.json").read_bytes())
    digest = lock.pop("lock_sha256")
    if (
        design["version"] != 1
        or digest != design["pilot_lock_sha256"]
        or json_digest(lock) != digest
    ):
        raise ValueError("RQ1 design requires the approved Pilot lock.")
    return design, lock


def variants(design, model):
    for scenario, names in design["scenarios"][model].items():
        for name in names:
            yield scenario, name


def read_manifest(directory, private=False):
    manifest_path = directory / "manifest.json"
    if manifest_path.is_symlink():
        raise ValueError("RQ1 manifest must be a regular file inside the bundle.")
    raw = manifest_path.read_bytes()
    manifest = json.loads(raw)
    claimed = manifest.pop("sha256")
    expected = PRIVATE_FILES if private else PUBLIC_FILES
    if (
        manifest["version"] != 1
        or canonical_json({**manifest, "sha256": claimed}) != raw
        or json_digest(manifest) != claimed
        or set(manifest["files"]) != expected
        or {p.name for p in directory.iterdir()} != {"manifest.json", *expected}
    ):
        raise ValueError("Invalid or non-isolated RQ1 bundle.")
    for name, digest in manifest["files"].items():
        if (directory / name).is_symlink() or sha256(directory / name) != digest:
            raise ValueError(f"RQ1 checksum mismatch: {name}")
    return {**manifest, "sha256": claimed}


def assert_separate(*paths):
    resolved = [path.resolve() for path in paths]
    for index, path in enumerate(resolved):
        if any(
            path.is_relative_to(other) or other.is_relative_to(path)
            for other in resolved[:index]
        ):
            raise ValueError(
                "RQ1 public, restricted and input directories must be separate."
            )


def publish(directory, manifest, frames, *, private=False):
    directory.parent.mkdir(parents=True, exist_ok=True)
    staging = directory.with_name(f".{directory.name}-{uuid4().hex}")
    staging.mkdir()
    try:
        for name, frame in frames.items():
            frame.to_csv(
                staging / name, index=False, lineterminator="\n", float_format="%.17g"
            )
        payload = {
            **manifest,
            "version": 1,
            "files": {name: sha256(staging / name) for name in frames},
        }
        sealed = {**payload, "sha256": json_digest(payload)}
        (staging / "manifest.json").write_bytes(canonical_json(sealed))
        if not directory.exists():
            try:
                staging.rename(directory)
            except OSError:
                if not directory.is_dir():
                    raise
        if read_manifest(directory, private=private) != sealed:
            raise ValueError(f"Refusing to replace a different RQ1 bundle: {directory}")
        return sealed
    finally:
        if staging.exists():
            shutil.rmtree(staging)


def timestamp(manifest, tick):
    start = datetime.fromisoformat(manifest["clock_start"])
    return (
        (start + timedelta(seconds=tick * manifest["seconds_per_sample"]))
        .isoformat()
        .replace("+00:00", "Z")
    )


def entries(ids, seed, percentages):
    return {key: pool_and_rank(seed, key, percentages) for key in ids}


def feedback_tick(seed, key, position, window_size, delay):
    first, last = (int(value * window_size) for value in delay)
    return position + 1 + first + stable_hash(seed, "delay", key) % (last - first + 1)


def quota_for(membership, manifest, ablation):
    model, design = manifest["policy"], manifest["budget"]
    factor = {"quota-half": 0.5, "quota-one-half": 1.5}.get(ablation, 1) * design[
        "factor"
    ]
    window_count = len(manifest["windows"])
    due = (window_count + model["audit_k"] - 1) // model["audit_k"]
    demands = {
        "verify": (due + 1) * (model["m1"] + model["m2"]),
        **{
            pool: (model[key]["rows"] * design["collection_percent"] + 99) // 100
            for pool, key in (("train", "retrain"), ("gate", "gate"))
        },
    }
    return {
        pool: min(
            sum(assigned == pool for assigned, _ in membership.values()),
            int(demands[pool] * factor),
        )
        for pool in POOLS
    }

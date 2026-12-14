"""Read-only RQ1 v1 public bundles. The web and Celery images have no offline Replay imports."""

import csv
import hashlib
import io
import json
import math
import re
from collections import Counter
from datetime import datetime, timedelta
from functools import lru_cache
from pathlib import Path

from django.conf import settings
from django.utils import timezone

from apps.ct.bootstrap import sha256
from apps.ct.evidence import MAX_ROWS, MAX_SNAPSHOT_BYTES
from apps.ct.labeling import digest
from ct_statistics import canonical_json, pool_and_rank

DESIGN = "b21405135d79aff83fcfe8f8150d0bd50ba9cbb89c47caffb34c14ae729fd2e9"
MIB = 1024**2
INVALID = (KeyError, TypeError, ValueError, AttributeError, IndexError, OverflowError, RecursionError, csv.Error)


def require(condition):
    if not condition:
        raise ValueError("Invalid or incompatible Replay input.")


def regular(path, limit):
    require(not path.is_symlink() and path.is_file())
    stat = path.stat()
    require(0 < stat.st_size <= limit)
    return stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns


def read(path):
    regular(path, MIB)
    with path.open("rb") as stream:
        raw = stream.read(MIB + 1)
    require(len(raw) <= MIB)
    return raw


def catalog(project):
    if not settings.RQ1_REPLAY_CATALOG:
        return {}
    path = Path(settings.RQ1_REPLAY_CATALOG)
    entries = json.loads(read(path)).get(str(project.public_id), {})
    require(isinstance(entries, dict) and len(entries) <= 32)
    return entries


def approved(entry):
    root = Path(settings.RQ1_REPLAY_CATALOG).parent
    design = json.loads(read(root / "rq1-design-v1.json"))
    lock = json.loads(read(root / "pilot-config.lock.json"))
    require(digest(design) == DESIGN and lock.pop("lock_sha256") == digest(lock) == design["pilot_lock_sha256"])
    directory = root
    parts = entry["episode"].split("/")
    require(len(parts) == 4)
    for part in parts:
        require(re.fullmatch(r"[\w-]+", part))
        directory /= part
        require(not directory.is_symlink())
    require({p.name for p in directory.iterdir()} == {"manifest.json", "samples.csv", "reference.csv"})
    raw = read(directory / "manifest.json")
    m = json.loads(raw)
    require(raw == canonical_json(m) and m.pop("sha256") == digest(m) == entry["checksum"])
    model, seed, scenario, variant = (m[key] for key in ("model", "seed", "scenario", "variant"))
    policy = lock["models"][model]
    schema = read(root / model / "feature_schema.json")
    require(
        m["version"] == 1 and m["design_sha256"] == DESIGN and m["pilot_lock_sha256"] == design["pilot_lock_sha256"]
        and m["episode"] == entry["episode"] == f"{model}/{seed}/{scenario}/{variant}"
        and m["scope"] in ("pilot", "benchmark") and type(seed) is int and seed in lock[f"{m['scope']}_seeds"]
        and variant in design["scenarios"][model][scenario]
        and m["clock_start"] == design["clock_start"] and m["seconds_per_sample"] == design["seconds_per_sample"]
        and m["policy"] == policy and m["snapshot_id"] == policy["snapshot_id"]
        and sha256(schema) == policy["champion"]["feature_schema_sha256"] and json.loads(schema) == m["schema"]
        and m["source_sha256"]["pilot"] == policy["pilot_manifest_sha256"]
        and (m["scope"] == "pilot" or re.fullmatch("[0-9a-f]{64}", m["source_sha256"]["benchmark"]))
        and m["pool_percent"] == lock["pool_percent"] and m["gate"] == lock["gate"]
        and m["threshold"] == policy["champion"]["decision_threshold"]
        and m["budget"] == {
            "factor": lock["tight_quota_factor"] if scenario == "S5" else 1,
            "delay": lock["feedback_delay_windows"]["delayed_tight" if scenario == "S5" else "normal"],
            "collection_percent": lock["collection_quota_percent"],
        }
        and set(m["files"]) == {"samples.csv", "reference.csv"}
        and 0 < len(m["windows"]) <= 128 and 0 < policy["window_size"] <= MAX_ROWS
    )
    samples, reference = directory / "samples.csv", directory / "reference.csv"
    # Only cache validation of immutable local mounts. Rehash the exact bytes used for each insertion.
    slices, quotas = validate(samples, raw, regular(samples, 128 * MIB), regular(reference, 128 * MIB))
    return m, samples, slices, quotas


def fields(line):
    require(0 < len(line) < 65536 and b"\0" not in line)
    return next(csv.reader([line.decode("utf-8")], strict=True))


def timestamp(start, offset):
    return (start + timedelta(seconds=offset)).isoformat().replace("+00:00", "Z")


@lru_cache(maxsize=8)
def validate(samples, raw, sample_stat, reference_stat):
    m = json.loads(raw)
    schema, policy = m["schema"], m["policy"]
    features = schema["feature_order"]
    numeric = [features.index(name) + 1 for name in schema["numeric_features"]]
    with samples.with_name("reference.csv").open("rb") as stream:
        require(fields(stream.readline(65536)) == [*features, "prediction"])
        stream.seek(0)
        require(hashlib.file_digest(stream, "sha256").hexdigest() == m["files"]["reference.csv"])

    start = datetime.fromisoformat(m["clock_start"])
    size = policy["window_size"]
    seen, slices, counts = set(), [], Counter()
    checksum = hashlib.sha256()
    with samples.open("rb") as stream:
        header = stream.readline(65536)
        require(fields(header) == ["sample_id", *features, "probability", "observed_at"])
        checksum.update(header)
        for ordinal, window in enumerate(m["windows"], 1):
            first, end = (ordinal - 1) * size, window["end"]
            require(type(end) is int and first < end <= first + size)
            require(end == first + size or ordinal == len(m["windows"]))
            keys, offset, part = [], stream.tell(), hashlib.sha256()
            for tick in range(first, end):
                line = stream.readline(65536)
                checksum.update(line)
                part.update(line)
                row = fields(line)
                require(len(row) == len(features) + 3 and row[-1] == timestamp(start, tick))
                key = row[0]
                require(0 < len(key) <= 255 and key.strip() == key and key not in seen)
                require(0 <= float(row[-2]) <= 1 and all(math.isfinite(float(row[i])) for i in numeric))
                seen.add(key)
                keys.append(key)
                pool, _ = pool_and_rank(m["seed"], key, m["pool_percent"])
                counts[pool] += 1
            length = stream.tell() - offset
            require(length <= MAX_SNAPSHOT_BYTES and window == {
                "ordinal": ordinal, "start": first, "end": end, "full": end == first + size,
                "starts_at": timestamp(start, first), "ends_at": timestamp(start, end),
                "membership_sha256": digest(keys),
            })
            slices.append((offset, length, part.hexdigest()))
        require(not stream.read(1) and checksum.hexdigest() == m["files"]["samples.csv"])
    split = policy["split"][m["scope"]]
    require(len(seen) <= split["rows"] and start + timedelta(seconds=len(seen)) <= timezone.now())
    # BAF S0 selects month six. BAF variants replace part of the base cohort.
    if m["model"] == "diabetes-logreg" or m["scenario"] in ("S3", "S4"):
        require(len(seen) == split["rows"] and digest(sorted(seen)) == split["membership_sha256"])
    elif m["scenario"] != "S0":
        require(len(seen) == split["rows"])
        names = {"variant-III", "variant-IV", "variant-V"} if m["variant"] == "alternating" else {m["variant"]}
        if m["variant"] == "no-feedback":
            names = {"variant-III"}
        require(all(re.fullmatch("[0-9a-f]{64}", m["source_sha256"][name]) for name in names))

    # RQ1 contracts.quota_for, full B4 only. Quotas vary by episode, seed and S5.
    budget = m["budget"]
    due = math.ceil(len(slices) / policy["audit_k"])
    demand = {
        "verify": (due + 1) * (policy["m1"] + policy["m2"]),
        "train": math.ceil(policy["retrain"]["rows"] * budget["collection_percent"] / 100),
        "gate": math.ceil(policy["gate"]["rows"] * budget["collection_percent"] / 100),
    }
    return slices, {pool: min(counts[pool], int(n * budget["factor"])) for pool, n in demand.items()}


def rows(samples, slice_info):
    offset, size, expected = slice_info
    with samples.open("rb") as stream:
        stream.seek(offset)
        data = stream.read(size)
    require(sha256(data) == expected)
    return csv.reader(io.StringIO(data.decode("utf-8"), newline=""), strict=True)

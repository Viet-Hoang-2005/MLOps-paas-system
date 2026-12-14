"""Custodian-only audit. Never load a model or export sample rows."""

import csv
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from models.dataset_snapshot import sha256, verify
from replay import pilot
from replay.pilot_data import BENCHMARK_FILES, PILOT_FILES, json_digest, verify_bundle
from replay.rq1.contracts import ROOT, assert_separate, read_manifest, variants
from replay.rq1.prepare import align_bundle
from replay.rq1.report import summarize

from .protocol import require


def read(path):
    return json.loads(path.read_bytes())


def check(rows, name, action, *args):
    try:
        detail = action(*args)
        rows[name] = {"status": "PASS", "detail": detail}
        return detail
    except FileNotFoundError:
        status, reason = "MISSING", "File not found"
    except PermissionError:
        status, reason = "UNVERIFIED", "Read access denied"
    except (
        OSError,
        ValueError,
        KeyError,
        TypeError,
        IndexError,
        AttributeError,
        csv.Error,
    ) as exc:
        status = "FAIL"
        reason = str(exc)[:160] if type(exc) is ValueError else type(exc).__name__
    rows[name] = {"status": status, "reason": reason}
    return None


def digest(path, expected=None):
    require(not path.is_symlink(), "Unexpected symbolic link")
    value = sha256(path)
    require(expected is None or value == expected, f"Checksum mismatch for {path.name}")
    return value


def champion(rows, model, folder, locked, snapshot):
    identity = locked["champion"]
    files = {
        "calibration": "calibration.json",
        "input_schema": "input_schema.json",
        "feature_schema": "feature_schema.json",
        "training_config": "config.json",
        "label_mapping": "label_mapping.json",
        "model": "model.joblib",
    }
    if model == "baf-mlp":
        files.update(model="model.pt", transformer="preprocessor.skops")
    for key, name in files.items():
        check(
            rows,
            f"{model}/champion/{name}",
            digest,
            folder / name,
            identity[key + "_sha256"],
        )

    def provenance():
        cal = read(folder / "calibration.json")
        origin = read(folder / "snapshot.json")
        report = read(folder / "training_report.json")
        require(
            origin["snapshot_id"] == locked["snapshot_id"]
            and origin["schema_sha256"] == identity["feature_schema_sha256"]
            and all(
                cal[k] == identity[k]
                for k in ("decision_threshold", "calibration_version")
            )
            and report["training_mode"] == "initial",
            "Champion provenance mismatch",
        )
        manifest = read(snapshot / "manifest.json")
        for role, part in zip(
            ("train", "validation", "calibration", "report"),
            ("initial_train", "validation", "calibration", "reference"),
            strict=True,
        ):
            require(
                report["input_partitions"][role]["sha256"]
                == manifest["files"][part + ".csv"]["sha256"],
                "Training partition mismatch",
            )
        return {
            n: digest(folder / n) for n in ("snapshot.json", "training_report.json")
        }

    check(rows, model + "/provenance", provenance)


def split(root, model, locked):
    groups = []
    for scope, names in (("pilot", PILOT_FILES), ("benchmark", BENCHMARK_FILES)):
        folder = root / scope / model
        manifest = verify_bundle(folder, scope, names)
        if scope == "pilot":
            digest(folder / "manifest.json", locked["pilot_manifest_sha256"])
        require(
            manifest["model"] == model
            and manifest["snapshot_id"] == locked["snapshot_id"]
            and manifest["split"] == locked["split"],
            "Split lineage mismatch",
        )
        frame = align_bundle(folder, manifest, scope)
        groups.append(
            (
                set(frame["sample_id"]),
                set(frame["patient_nbr"]) if model == "diabetes-logreg" else set(),
            )
        )
    require(
        all(a.isdisjoint(b) for a, b in zip(*groups, strict=True)),
        "Overlapping samples or patients",
    )
    return {
        scope: digest(root / scope / model / "manifest.json")
        for scope in ("pilot", "benchmark")
    }


def episode(public, private, key, entry, protocol, locked):
    pub = read_manifest(public / key)
    labels = read_manifest(private / key, private=True)
    model, seed, scenario, variant = key.split("/")
    require(
        pub["sha256"] == entry["manifest_sha256"] == labels["public_sha256"]
        and pub["episode"] == key
        and pub["model"] == model
        and pub["seed"] == int(seed)
        and pub["scenario"] == scenario
        and pub["variant"] == variant
        and pub["scope"] == "pilot"
        and pub["policy"] == locked
        and pub["snapshot_id"] == locked["snapshot_id"]
        and all(pub[k] == protocol[k] for k in ("design_sha256", "pilot_lock_sha256")),
        "Episode lineage mismatch",
    )
    with (
        (public / key / "samples.csv").open(encoding="utf8", newline="") as a,
        (private / key / "labels.csv").open(encoding="utf8", newline="") as b,
    ):
        samples = csv.DictReader(a)
        require(
            set(samples.fieldnames)
            == {
                "sample_id",
                "probability",
                "observed_at",
                *pub["schema"]["feature_order"],
            },
            "Unexpected public columns",
        )
        ids = []
        for row, label in zip(samples, csv.DictReader(b), strict=True):
            require(
                row["sample_id"] == label["sample_id"] and label["label"] in ("0", "1"),
                "Private membership mismatch",
            )
            ids.append(row["sample_id"])
    pos = 0
    for w in pub["windows"]:
        require(
            w["start"] == pos
            and w["end"] > pos
            and json_digest(ids[pos : w["end"]]) == w["membership_sha256"],
            "Invalid window membership",
        )
        pos = w["end"]
    require(pos == len(ids) > 0, "Incomplete episode")
    return {
        "public": pub["sha256"],
        "private": labels["sha256"],
        "windows": len(pub["windows"]),
    }


def index_checks(rows, public, private, model, design, protocol, locked):
    seed = protocol["pilot_seed"]
    name = f"index-{model}-pilot-all-{seed}.json"
    path = public / name
    index = read(path)
    expected = {f"{model}/{seed}/{s}/{v}" for s, v in variants(design, model)}
    entries = index["episodes"]
    require(
        index["version"] == 1
        and index["model"] == model
        and index["scope"] == "pilot"
        and index["design_sha256"] == protocol["design_sha256"]
        and {e["episode"] for e in entries} == expected
        and len(entries) == len(expected),
        "Unexpected Pilot index",
    )
    for entry in entries:
        key = entry["episode"]
        if entry["status"] == "BLOCKED":
            rows[key] = {"status": "BLOCKED", "reason": entry["reason"]}
        else:
            require(entry["status"] == "READY", "Unknown episode state")
            check(rows, key, episode, public, private, key, entry, protocol, locked)
    return digest(path)


def summary(root, rows):
    paths = [
        root / name / "run-index.json"
        for name in ("results-baf-b4", "results-diabetes")
    ]
    hashes = {p.parent.name: digest(p) for p in paths}
    seen = set()
    for path in paths:
        for entry in read(path)["cells"]:
            identity = (entry["episode"], entry["policy"], entry["ablation"])
            require(
                identity not in seen and entry["scope"] == "pilot",
                "Duplicate or non-Pilot result",
            )
            seen.add(identity)
            if entry["status"] == "BLOCKED":
                require(
                    rows[entry["episode"]]["reason"] == entry["reason"],
                    "Unexpected block reason",
                )
                continue
            target = path.parent / entry["result"]
            require(
                target.resolve().is_relative_to(path.parent.resolve())
                and not target.is_symlink(),
                "Unsafe result path",
            )
            result = read(target)
            require(
                entry["status"] == "COMPLETED"
                and all(
                    result[k] == entry[k]
                    for k in (
                        "scope",
                        "episode",
                        "policy",
                        "ablation",
                        "manifest_sha256",
                    )
                ),
                "Run index mismatch",
            )
    with TemporaryDirectory() as temp:
        report = summarize(paths, Path(temp))
        for name in ("summary.json", "cells.csv", "paired.csv"):
            hashes[name] = digest(
                root / "pilot-summary" / name, sha256(Path(temp) / name)
            )
    require(report["cells"], "Empty Pilot report")
    for row in report["cells"]:
        evidence = rows[row["episode"]]
        require(
            row["scope"] == "pilot"
            and (
                (row["status"] == "BLOCKED" and evidence["status"] == "BLOCKED")
                or (
                    row["status"] == "COMPLETED"
                    and evidence["detail"]["public"] == row["manifest_sha256"]
                )
            ),
            "Report does not match Pilot index",
        )
    return hashes


def snapshot_id(path):
    manifest = verify(path)
    for role in (
        "initial_train",
        "validation",
        "calibration",
        "reference",
        "historical_holdout",
    ):
        require(
            (path / (role + ".csv")).stat().st_size <= 512 * 1024**2,
            "Partition exceeds CT limit",
        )
    return json_digest(manifest)


def recipe_digest(path, expected):
    require(path.stat().st_size <= 1024**2, "Recipe exceeds CT limit")
    return digest(path, expected)


def inventory(data, protocol, design, lock):
    rows = {}
    pilot_root = data / "pilot-1.3"
    v2 = pilot_root / "v2"
    root = data / "rq1-2a-final"
    public, private = root / "pilot-public", root / "pilot-private"
    assert_separate(public, private, pilot_root)

    def verify_lock():
        paths = [
            v2 / "verified-reports" / (model + ".json") for model in lock["models"]
        ]
        rebuilt = pilot.lock(paths, pilot.read_design(pilot.DESIGN))
        require(
            rebuilt["lock_sha256"] == protocol["pilot_lock_sha256"],
            "Pilot reports differ from lock",
        )
        return rebuilt["lock_sha256"]

    check(rows, "pilot-lock", verify_lock)
    for model, locked in lock["models"].items():
        snapshot = (
            pilot_root / "custodian" / model.split("-")[0] / locked["snapshot_id"]
        )
        check(rows, model + "/snapshot", snapshot_id, snapshot)
        champion(rows, model, pilot_root / "champions" / model, locked, snapshot)
        check(rows, model + "/split", split, v2, model, locked)
        recipe = ROOT.parent / "models" / model / "training"
        files = {
            n: check(
                rows,
                model + "/recipe/" + n,
                recipe_digest,
                recipe / n,
                locked["champion"]["feature_schema_sha256"]
                if n == "feature_schema.json"
                else None,
            )
            for n in (
                "config.json",
                "train.py",
                "requirements.txt",
                "feature_schema.json",
            )
        }
        if all(files.values()):
            check(rows, model + "/recipe_id", json_digest, files)
        check(
            rows,
            model + "/index",
            index_checks,
            rows,
            public,
            private,
            model,
            design,
            protocol,
            locked,
        )
    check(rows, "pilot-summary", lambda: summary(root, rows))
    rows["benchmark/official-matrix"] = {
        "status": "UNVERIFIED",
        "reason": "Official seeds require a separate phase 4A audit",
    }
    return rows

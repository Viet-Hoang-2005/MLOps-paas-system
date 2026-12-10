"""Run and lock the phase 1.3 offline Pilot without reading benchmark labels."""

import argparse
import itertools
import json
from pathlib import Path

import pandas as pd

from models.dataset_snapshot import canonical_json, sha256
from replay.pilot_champion import score_champion
from replay.pilot_data import (
    PILOT_FILES,
    check_ids,
    json_digest,
    prepare,
    read_csv,
    verify_bundle,
    write_json,
)
from replay.pilot_simulation import (
    failures,
    gate_fixture_outcomes,
    run_grid,
    select_candidate,
)

DESIGN = Path(__file__).with_name("pilot-design-v2.json")


def read_design(path: Path) -> dict:
    design = json.loads(path.read_bytes())
    if (
        design["verify_confidence_level"] != .95 or design["pilot_percent"] != 20
        or set(design["pilot_seeds"]) & set(design["benchmark_seeds"])
        or any(len(design[key]) != 3 or len(set(design[key])) != 3 for key in ("pilot_seeds", "benchmark_seeds"))
        or sorted(design["pool_percent"]) != ["gate", "train", "verify"]
        or any(value <= 0 for value in design["pool_percent"].values())
        or sum(design["pool_percent"].values()) != 100
        or any(not 0 <= model["delta_keep"] < model["delta_harm"] <= 1 for model in design["models"].values())
    ):
        raise ValueError("Pilot design has inconsistent parameters or seed sets.")
    return design


def run(pilot: Path, champion: Path, design: dict) -> dict:
    manifest = verify_bundle(pilot, "pilot", PILOT_FILES)
    if json_digest(design) != manifest["design_sha256"]:
        raise ValueError("Pilot data was prepared for a different design.")
    model = manifest["model"]
    features = read_csv(pilot / "replay_features.csv")
    metadata = read_csv(pilot / "replay.metadata.csv")
    raw_labels = read_csv(pilot / "replay_labels.csv")
    expected = set(metadata["sample_id"])
    for frame in (metadata, raw_labels, features):
        check_ids(frame, expected)
    members = manifest["split"]["pilot"]
    if len(expected) != members["rows"] or json_digest(sorted(expected)) != members["membership_sha256"]:
        raise ValueError("Pilot membership does not match the sealed split.")
    frame = metadata.assign(order=metadata["order"].astype(int)).sort_values("order").merge(
        features, on="sample_id", validate="one_to_one",
    ).merge(raw_labels, on="sample_id", validate="one_to_one")
    frames = {
        "replay": frame, "calibration": read_csv(pilot / "calibration.csv"),
        "reference": read_csv(pilot / "reference.csv"),
    }
    scores, mapping, identity = score_champion(model, champion, manifest, frames)
    threshold = identity["decision_threshold"]
    diagnostics = {}
    for name, rows in frames.items():
        labels = rows["Label"].map({mapping["0"]: False, mapping["1"]: True})
        if labels.isna().any() or labels.nunique() != 2:
            raise ValueError(f"Invalid or one-class Pilot labels: {name}")
        probability = scores[name]
        diagnostics[name] = {
            "rows": len(rows), "positive_rows": int(labels.sum()),
            "errors": int(((probability >= threshold) != labels).sum()),
            "brier": float(((probability - labels) ** 2).mean()),
        }
    probability = scores["replay"]
    predicted = probability >= threshold
    data = pd.DataFrame({
        "sample_id": frame["sample_id"], "label": frame["Label"] == mapping["1"], "predicted": predicted,
        "expected_error": predicted * (1 - probability) + (~predicted) * probability,
        "older": frame["customer_age"].astype(float).ge(50) if model == "baf-mlp" else frame["age"].eq("Over 60 years"),
    })
    candidates = run_grid(data, design, design["models"][model], diagnostics["reference"])
    for entry in candidates:
        entry["failures"] = failures(entry["runs"], design)
    return {
        "version": 1, "model": model, "design_sha256": json_digest(design),
        "snapshot_id": manifest["snapshot_id"], "pilot_manifest_sha256": sha256(pilot / "manifest.json"),
        "split": manifest["split"], "partitions": manifest["partitions"], "champion": identity,
        "diagnostics": diagnostics, "candidates": candidates, "selected": select_candidate(candidates, design),
        "gate_fixtures": gate_fixture_outcomes(design["gate"], design["models"][model]["gate"]),
    }


def lock(reports: list[Path], design: dict) -> dict:
    validated = {}
    for path in reports:
        raw = path.read_bytes()
        report = json.loads(raw)
        model = report["model"]
        if (
            raw != canonical_json(report) or report["version"] != 1 or model in validated
            or model not in design["models"] or report["design_sha256"] != json_digest(design)
        ):
            raise ValueError(f"Unexpected or mismatched Pilot report: {path}")
        policy = design["models"][model]
        candidates = report["candidates"]
        expected_grid = {
            (size, audit, m1, m2)
            for size, audit, (m1, m2) in itertools.product(
                policy["window_sizes"], design["audit_windows"], policy["verify_batches"],
            )
        }
        actual_grid = [tuple(entry[key] for key in ("window_size", "audit_k", "m1", "m2")) for entry in candidates]
        if len(actual_grid) != len(expected_grid) or set(actual_grid) != expected_grid:
            raise ValueError(f"Pilot report must contain the complete registered grid: {model}")
        selected = select_candidate(candidates, design)
        if selected is None or selected != report["selected"]:
            raise ValueError(f"No valid Pilot configuration to lock for {model}.")
        expected_gate = gate_fixture_outcomes(design["gate"], policy["gate"])
        if report.get("gate_fixtures") != expected_gate:
            raise ValueError(f"Gate fixture results differ from the registered design: {model}.")
        validated[model] = {
            **selected, "snapshot_id": report["snapshot_id"], "split": report["split"],
            "pilot_manifest_sha256": report["pilot_manifest_sha256"], "report_sha256": sha256(path),
            "champion": report["champion"],
            **{key: policy[key] for key in ("min_positive_labels", "retrain", "gate", "delta_keep", "delta_harm",
                                             "tau_disagree", "threshold_strategy")},
        }
    if set(validated) != set(design["models"]):
        raise ValueError("Lock requires a passing Pilot report from both models.")
    result = {key: value for key, value in design.items() if key != "models"}
    result.update(design_sha256=json_digest(design), models=validated)
    return {**result, "lock_sha256": json_digest(result)}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--design", type=Path, default=DESIGN)
    commands = parser.add_subparsers(dest="command", required=True)
    split = commands.add_parser("prepare")
    split.add_argument("model", choices=["baf-mlp", "diabetes-logreg"])
    split.add_argument("snapshot", type=Path)
    split.add_argument("pilot_dir", type=Path)
    split.add_argument("benchmark_dir", type=Path)
    evaluate = commands.add_parser("run")
    evaluate.add_argument("pilot_dir", type=Path)
    evaluate.add_argument("champion_dir", type=Path, help="Trusted local artifacts from pilot_champion.")
    evaluate.add_argument("report", type=Path)
    for command in ("lock", "verify-lock"):
        subparser = commands.add_parser(command)
        subparser.add_argument("config", type=Path)
        subparser.add_argument("reports", type=Path, nargs=2)
    args = parser.parse_args()
    design = read_design(args.design)
    try:
        if args.command == "prepare":
            result = prepare(args.model, args.snapshot, args.pilot_dir, args.benchmark_dir, design)
            print(json.dumps(result["split"], indent=2))
        elif args.command == "run":
            report = run(args.pilot_dir, args.champion_dir, design)
            write_json(args.report, report)
            print(json.dumps(report["selected"], indent=2))
        else:
            payload = lock(args.reports, design)
            if args.command == "lock":
                write_json(args.config, payload)
            elif args.config.read_bytes() != canonical_json(payload):
                raise ValueError("Locked config differs from the passing Pilot reports.")
            print(payload["lock_sha256"])
    except (ValueError, OSError) as error:
        parser.exit(2, f"Pilot: {error}\n")


if __name__ == "__main__":
    main()

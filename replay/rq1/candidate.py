"""Attach real, local Candidate comparisons to an existing sealed RQ1 summary."""

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from importlib import import_module
from pathlib import Path

from models.dataset_snapshot import sha256, snapshot_manifest, verify_payload
from replay.ct_core import verdict
from replay.demo.protocol import load, require, utc
from replay.pilot_champion import TRAIN_FILES, score_champion, train_champion
from replay.pilot_data import read_csv, write_json
from replay.rq1.contracts import assert_separate
from replay.rq1.engine import EvaluatorClient, Replay
from replay.rq1.prepare import verify_champion
from replay.rq1.recovery import summarize_candidate


class Comparison(Replay):
    """Keep the original comparison arm unchanged and freeze its approved feedback."""

    def finish_collection(self):
        collection = self.collection
        super().finish_collection()
        if self.log[-1]["action"] == "READY_FOR_RETRAIN":
            self.approved = {
                pool: self.labels_for(requests)
                for pool, requests in collection.requests.items()
            }

    def frame(self, pool):
        labels = self.approved[pool]
        frame = (
            self.samples.set_index("sample_id")
            .loc[list(labels), self.manifest["schema"]["feature_order"]]
            .copy()
        )
        frame["Label"] = [
            self.manifest["class_mapping"][str(label)] for label in labels.values()
        ]
        return frame


def replay_decisions(public, restricted, result):
    policy = result["policy"]
    command = [
        sys.executable,
        "-m",
        "replay.rq1",
        "serve",
        str(public),
        str(restricted),
        policy,
    ]
    if result["ablation"]:
        command.extend(["--ablation", result["ablation"]])
    drift = {
        (result["manifest_sha256"], w["ordinal"]): w["drift"]
        for w in result["evidence"]
    }
    with subprocess.Popen(
        command,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
        encoding="utf-8",
    ) as process:
        try:
            client = EvaluatorClient(process.stdout, process.stdin)
            replay = Comparison(
                public, policy, result["ablation"], client, drift_cache=drift
            )
            repeated = replay.run()
            for key in (
                "episode",
                "model",
                "scope",
                "seed",
                "variant",
                "scenario",
                "policy",
                "ablation",
                "manifest_sha256",
                "decisions",
                "ledger",
                "requests",
                "evaluation",
            ):
                require(repeated[key] == result[key], f"Changed Replay {key}.")
        finally:
            process.stdin.close()
        require(process.wait(timeout=15) == 0, "Evaluator failed.")
    return replay


def train_and_gate(replay, snapshot, champion, candidate):
    metrics = import_module("services.evaluation-gate.runner").metrics
    manifest = replay.manifest
    model = manifest["model"]
    policy = replay.policy
    require(snapshot.name == policy["snapshot_id"], "Different training snapshot.")
    base = snapshot_manifest(snapshot)
    verify_champion(manifest, champion, policy)
    base.update(
        snapshot_id=snapshot.name,
        partitions={
            Path(name).stem: base["files"][name] for name in TRAIN_FILES.values()
        },
    )
    frames = {
        "gate": replay.frame("gate"),
        "historical_holdout": read_csv(
            verify_payload(snapshot, base, "historical_holdout.csv")
        ),
    }
    digest = train_champion(model, snapshot, candidate, feedback=replay.frame("train"))
    gate = {"status": "scored", "gate": {}, "historical_holdout": {}}
    for role, path, retrain in (
        ("champion", champion, None),
        ("candidate", candidate, digest),
    ):
        scores, mapping, identity = score_champion(
            model, path, base, frames, retrain_digest=retrain
        )
        require(mapping == manifest["class_mapping"], "Unexpected label mapping.")
        if role == "champion":
            require(identity == policy["champion"], "Champion identity changed.")
        for name, frame in frames.items():
            labels = frame["Label"].map({mapping["0"]: 0, mapping["1"]: 1})
            require(not labels.isna().any(), "Unknown Gate class.")
            predictions = [
                (float(p), bool(p >= identity["decision_threshold"]))
                for p in scores[name]
            ]
            gate[name][role] = metrics(
                labels.tolist(), predictions, policy["gate"]["metric"]
            )
    return gate, identity, base, digest


def offline(replay, result, snapshot, champion):
    tick = next(
        d["tick"] for d in result["decisions"] if d["action"] == "READY_FOR_RETRAIN"
    )
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "candidate"
        gate, identity, base, digest = train_and_gate(replay, snapshot, champion, path)
        passed = verdict(gate, replay.manifest["gate"])[0] == "pass"
        version = identity["calibration_version"]
        predictions = {}
        if passed and tick < len(replay.samples):
            future = replay.samples.iloc[tick:]
            scores, _, _ = score_champion(
                result["model"], path, base, {"future": future}, retrain_digest=digest
            )
            predictions = {
                key: {"version": version, "probability": float(p)}
                for key, p in zip(future["sample_id"], scores["future"], strict=True)
            }
    return {
        "source": "offline_candidate",
        "gate": gate,
        "train_tick": tick,
        "verdict_tick": tick,
        "promote_tick": tick if passed else None,
        "wall_times": [],
        "version": version,
        "threshold": identity["decision_threshold"],
        "predictions": predictions,
    }


def compare(args, result, executed, lock, design):
    episode = result["episode"]
    public, restricted = args.public / episode, args.restricted / episode
    require(
        public.resolve().is_relative_to(args.public.resolve())
        and restricted.resolve().is_relative_to(args.restricted.resolve()),
        "Invalid episode path.",
    )
    replay = replay_decisions(public, restricted, result)
    if executed is not None:
        require(
            executed["source"] == "executed"
            and executed["ct_run_id"] == result["ct_run_id"]
            and executed["manifest_sha256"] == result["manifest_sha256"],
            "Wrong executed run.",
        )
        evidence = executed
    else:
        evidence = offline(replay, result, args.snapshot, args.champion)
    evidence.update(
        {
            key: result[key]
            for key in ("episode", "policy", "ablation", "manifest_sha256")
        }
    )
    predictions = evidence.pop("predictions")
    evidence.update(
        reference_error=replay.reference_error, future=[], measured_at=utc()
    )
    if evidence["promote_tick"] is not None:
        payload = {
            k: evidence[k]
            for k in ("manifest_sha256", "promote_tick", "version", "threshold")
        }
        payload["predictions"] = predictions
        evaluated = subprocess.run(
            [
                sys.executable,
                "-m",
                "replay.rq1.post_update",
                str(public),
                str(restricted),
                result["policy"],
            ],
            input=json.dumps(payload, allow_nan=False),
            capture_output=True,
            text=True,
            check=True,
        )
        evidence["future"] = json.loads(evaluated.stdout)
    else:
        require(not predictions, "Predictions supplied without promotion.")
    evidence["summary"] = summarize_candidate(result, evidence, lock, design)
    return evidence


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("summary", "output", "run_index", "public", "restricted"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--policy", choices=["B1", "B2", "B3", "B4", "B5"])
    parser.add_argument("--scenario", choices=["S2", "S3", "S5"])
    parser.add_argument("--snapshot", type=Path)
    parser.add_argument("--champion", type=Path)
    parser.add_argument("--executed", type=Path)
    args = parser.parse_args()
    if not args.executed and not (args.snapshot and args.champion):
        parser.error("Provide --snapshot and --champion or --executed.")
    assert_separate(args.summary, args.output, args.public, args.restricted)
    if args.output.exists():
        raise FileExistsError(args.output)
    _, design, lock = load()
    summary = json.loads((args.summary / "summary.json").read_bytes())
    require(
        type(summary["version"]) is int and summary["version"] in (1, 2),
        "Unsupported summary.",
    )
    summary.update(version=2)
    for key in ("subgroups", "ablations", "candidates"):
        summary.setdefault(key, [])
    index = json.loads(args.run_index.read_bytes())
    require(
        type(index["version"]) is int and index["version"] == 1,
        "Unsupported run index.",
    )
    executed = json.loads(args.executed.read_bytes()) if args.executed else None
    added = 0
    for entry in index["cells"]:
        if (
            entry["status"] != "COMPLETED"
            or entry["scope"] == "fixture"
            or entry["policy"] not in {"B1", "B2", "B3", "B4", "B5"}
            or (args.policy and entry["policy"] != args.policy)
            or (args.scenario and entry["episode"].split("/")[2] != args.scenario)
        ):
            continue
        path = args.run_index.parent / entry["result"]
        require(
            path.resolve().is_relative_to(args.run_index.parent.resolve())
            and sha256(path) == entry["result_sha256"],
            "Invalid result path or checksum.",
        )
        result = json.loads(path.read_bytes())
        if (
            result["scenario"] not in {"S2", "S3", "S5"}
            or result["policy"] != entry["policy"]
            or not result["metrics"]["ready_for_retrain"]
            or (executed and result.get("ct_run_id") != executed["ct_run_id"])
        ):
            continue
        keys = ("episode", "policy", "ablation", "manifest_sha256")
        identity = tuple(result[k] for k in keys)
        require(
            any(tuple(row.get(k) for k in keys) == identity for row in summary["cells"])
            and not any(
                tuple(row[k] for k in keys) == identity for row in summary["candidates"]
            ),
            "Missing or duplicate comparison.",
        )
        evidence = compare(args, result, executed, lock, design)
        summary["candidates"].append(evidence)
        added += 1
    require(added, "No eligible READY_FOR_RETRAIN cell.")
    args.output.mkdir(parents=True, exist_ok=False)
    for name in ("cells.csv", "paired.csv"):
        shutil.copyfile(args.summary / name, args.output / name)
    write_json(args.output / "summary.json", summary)
    print(json.dumps({"added": added, "sha256": sha256(args.output / "summary.json")}))


if __name__ == "__main__":
    main()

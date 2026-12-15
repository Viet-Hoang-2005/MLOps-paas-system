"""Prepare, run and summarize the offline RQ1 experiment matrix."""

import argparse
import json
import socket
import sys
from pathlib import Path

from models.dataset_snapshot import sha256
from replay.pilot_data import json_digest, write_json
from replay.rq1.contracts import (
    POLICIES,
    assert_separate,
    design_and_lock,
    read_manifest,
)


def run_matrix(args):
    from replay.rq1.engine import run_cell

    if (args.restricted is None) == (args.evaluator is None):
        raise ValueError(
            "Supply either the restricted root for local execution or a dedicated Evaluator address."
        )
    public = args.index.parent
    if args.restricted:
        assert_separate(public, args.restricted, args.output)
    else:
        assert_separate(public, args.output)
    index = json.loads(args.index.read_bytes())
    design, _ = design_and_lock()
    if (
        index["version"] != 1
        or index["scope"] not in {"fixture", "pilot", "benchmark"}
        or index["design_sha256"] != json_digest(design)
    ):
        raise ValueError("Index version or study design does not match this runner.")
    options = [(name, None) for name in args.policy or POLICIES]
    if args.ablation:
        options = [("B4", name) for name in args.ablation]
    elif not args.policy and index["model"] == "baf-mlp":
        options.extend(("B4", name) for name in design["ablations"])
    episodes = [
        row
        for row in index["episodes"]
        if (args.scenario is None or row["episode"].split("/")[2] in args.scenario)
        and (args.episode is None or row["episode"] == args.episode)
    ]
    if not episodes or (args.evaluator and (len(episodes) != 1 or len(options) != 1)):
        raise ValueError(
            "Select existing episodes and use a dedicated Evaluator only for a single cell."
        )
    address = endpoint(args.evaluator) if args.evaluator else None
    entries = []
    cache = {}
    for row in episodes:
        episode = Path(row["episode"])
        if len(episode.parts) != 4 or not (public / episode).resolve().is_relative_to(
            public.resolve()
        ):
            raise ValueError("Invalid episode path in index.")
        if (
            row["status"] == "READY"
            and read_manifest(public / episode)["sha256"] != row["manifest_sha256"]
        ):
            raise ValueError("Index and sealed episode checksums differ.")
        for policy, ablation in options:
            entry = {
                "scope": index["scope"],
                "episode": row["episode"],
                "policy": policy,
                "ablation": ablation,
            }
            if row["status"] == "BLOCKED":
                entries.append({**entry, "status": "BLOCKED", "reason": row["reason"]})
                continue
            if row["status"] != "READY":
                raise ValueError("Unknown episode status.")
            relative = (
                Path(index["scope"])
                / episode
                / (policy if ablation is None else f"{policy}-{ablation}")
            )
            result_path = args.output / relative / "result.json"
            command = None
            if args.restricted:
                command = [
                    sys.executable,
                    "-m",
                    "replay.rq1",
                    "serve",
                    str(public / episode),
                    str(args.restricted / episode),
                    policy,
                ]
                if ablation:
                    command += ["--ablation", ablation]
            result, timing = run_cell(
                public / episode,
                policy,
                ablation,
                command,
                args.fixture_gate,
                cache,
                address,
            )
            write_json(result_path, result)
            timing_path = result_path.with_name("timing.json")
            if not timing_path.exists():
                write_json(timing_path, timing)
            entries.append(
                {
                    **entry,
                    "status": "COMPLETED",
                    "result": result_path.relative_to(args.output).as_posix(),
                    "result_sha256": sha256(result_path),
                    "manifest_sha256": result["manifest_sha256"],
                }
            )
    write_json(args.output / "run-index.json", {"version": 1, "cells": entries})
    return {
        "completed": sum(row["status"] == "COMPLETED" for row in entries),
        "blocked": sum(row["status"] == "BLOCKED" for row in entries),
    }


def endpoint(value):
    host, separator, port = value.rpartition(":")
    if not separator or not host or not port.isdigit() or not 0 < int(port) < 65536:
        raise ValueError("Evaluator address must use HOST:PORT.")
    return host, int(port)


def serve_evaluator(args):
    from replay.rq1.evaluator import Evaluator, serve

    assert_separate(args.public, args.restricted)
    evaluator = Evaluator(args.public, args.restricted, args.policy, args.ablation)
    if args.listen is None:
        serve(evaluator, sys.stdin, sys.stdout)
    else:
        with socket.create_server(endpoint(args.listen)) as server:
            server.settimeout(120)
            print("Evaluator is listening.", file=sys.stderr, flush=True)
            connection, _ = server.accept()
            with connection:
                connection.settimeout(600)
                with (
                    connection.makefile("r", encoding="utf-8") as incoming,
                    connection.makefile("w", encoding="utf-8") as outgoing,
                ):
                    serve(evaluator, incoming, outgoing)


def parser():
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_subparsers(dest="command", required=True)
    scenarios = tuple(f"S{number}" for number in range(6))
    ablations = ("no-audit", "one-round", "quota-half", "quota-one-half")
    prepare = commands.add_parser("prepare")
    prepare.add_argument("model", choices=("baf-mlp", "diabetes-logreg"))
    prepare.add_argument("scope", choices=("fixture", "pilot", "benchmark"))
    prepare.add_argument("public", type=Path)
    prepare.add_argument("restricted", type=Path)
    for name in ("pilot", "champion", "snapshot", "benchmark", "variant-dir"):
        prepare.add_argument(f"--{name}", type=Path)
    prepare.add_argument("--scenario", choices=scenarios, action="append")
    prepare.add_argument("--seed", type=int, action="append")

    run = commands.add_parser("run")
    run.add_argument("index", type=Path)
    run.add_argument("output", type=Path)
    run.add_argument("--restricted", type=Path)
    run.add_argument("--evaluator", metavar="HOST:PORT")
    run.add_argument("--scenario", choices=scenarios, action="append")
    run.add_argument("--episode")
    selection = run.add_mutually_exclusive_group()
    selection.add_argument("--policy", choices=POLICIES, action="append")
    selection.add_argument("--ablation", choices=ablations, action="append")
    run.add_argument("--fixture-gate", choices=("PASS", "FAIL", "HOLD"), default="PASS")

    broker = commands.add_parser("serve")
    broker.add_argument("public", type=Path)
    broker.add_argument("restricted", type=Path)
    broker.add_argument("policy", choices=POLICIES)
    broker.add_argument("--ablation", choices=ablations)
    broker.add_argument("--listen", metavar="HOST:PORT")

    report = commands.add_parser("summarize")
    report.add_argument("output", type=Path)
    report.add_argument("run_index", type=Path, nargs="+")
    report.add_argument(
        "--official",
        action="store_true",
        help="Include benchmark subgroup, ablation and coverage tables.",
    )
    return cli


def main():
    cli = parser()
    args = cli.parse_args()
    try:
        if args.command == "serve":
            serve_evaluator(args)
            return
        if args.command == "prepare":
            from replay.rq1.prepare import prepare

            index, _ = prepare(
                args.model,
                args.scope,
                args.public,
                args.restricted,
                pilot=args.pilot,
                champion=args.champion,
                snapshot=args.snapshot,
                benchmark=args.benchmark,
                variant_dir=args.variant_dir,
                scenarios=args.scenario,
                seeds=args.seed,
            )
            output = {"index": str(index)}
        elif args.command == "run":
            output = run_matrix(args)
        else:
            from replay.rq1.report import summarize

            report = summarize(args.run_index, args.output, official=args.official)
            output = {"cells": len(report["cells"]), "paired": len(report["paired"])}
    except (ValueError, OSError, KeyError, RuntimeError) as exc:
        cli.exit(1, f"RQ1: {exc}\n")
    print(json.dumps(output, ensure_ascii=False))


if __name__ == "__main__":
    main()

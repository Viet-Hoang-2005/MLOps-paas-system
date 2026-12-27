"""Read-only demo preflight. Outputs are written once in a fresh audit directory."""

import argparse
import json
import subprocess
import sys
from pathlib import Path

from replay.pilot_data import json_digest

from . import report
from .infrastructure import infrastructure
from .inventory import inventory
from .protocol import load, require, utc


def parser():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--protocol-version", type=int, choices=(1, 2), default=2)
    commands = cli.add_subparsers(dest="command", required=True)
    commands.add_parser("validate")
    inv = commands.add_parser("inventory")
    inv.add_argument("--data-root", type=Path, default=Path("research/rq1-locked"))
    infra = commands.add_parser("infrastructure")
    src = infra.add_mutually_exclusive_group(required=True)
    src.add_argument("--ssh-host")
    src.add_argument("--kubeconfig", type=Path)
    infra.add_argument("--ssh-key", type=Path)
    infra.add_argument("--region", default="ap-southeast-1")
    for sub in (inv, infra):
        sub.add_argument("--output", type=Path, required=True)
    commands.add_parser("report").add_argument("--input", type=Path, required=True)
    verify = commands.add_parser("verify")
    verify.add_argument("--manifest", type=Path, required=True)
    verify.add_argument("--data-root", type=Path)
    verify.add_argument("--reviewer")
    verify.add_argument("--expected-sha256")
    verify.add_argument("--require-two-reviews", action="store_true")
    return cli


def run(args):
    protocol, design, lock = load(args.protocol_version)
    if args.command == "validate":
        return {
            "protocol_sha256": json_digest(protocol),
            "trials": sum(
                g["repeats"] * (len(g["mttr"]) + len(g["invariants"]))
                for g in protocol["rq2"]["groups"]
            ),
        }, True
    if args.command in ("inventory", "infrastructure"):
        rows = (
            inventory(args.data_root, protocol, design, lock)
            if args.command == "inventory"
            else infrastructure(args)
        )
        result = report.capture(args.output, args.command, protocol, rows)
        flags = report.readiness(rows, protocol)
        ok = (
            all(
                flags[k]
                for k in (
                    "pilot_import_ready",
                    "diabetes_demo_inputs_ready",
                    "baf_demo_inputs_ready",
                )
            )
            if args.command == "inventory"
            else flags["k3s_core_ready"]
        )
        return {
            "sha256": result["sha256"],
            "checks": len(rows),
            "blocked": sum(r["status"] == "BLOCKED" for r in rows.values()),
        }, ok
    if args.command == "report":
        manifest = report.report(args.input, protocol)
        flags = manifest["readiness"]
        return {"sha256": manifest["sha256"], **flags}, all(
            flags[k]
            for k in (
                "pilot_import_ready",
                "diabetes_demo_inputs_ready",
                "baf_demo_inputs_ready",
                "k3s_core_ready",
            )
        )
    manifest = report.verify(args.manifest, protocol)
    if args.expected_sha256:
        require(manifest["sha256"] == args.expected_sha256, "Unexpected manifest")
    if args.data_root:
        rows = inventory(args.data_root, protocol, design, lock)
        require(
            json_digest({"protocol": protocol, "inventory": rows})
            == manifest["input_sha256"],
            "Local input mismatch",
        )
    if args.reviewer:
        require(
            args.data_root and args.expected_sha256 and args.reviewer.strip(),
            "Review requires local inputs, reviewer and expected hash",
        )
        flags = manifest["readiness"]
        require(
            all(
                flags[k]
                for k in (
                    "pilot_import_ready",
                    "diabetes_demo_inputs_ready",
                    "baf_demo_inputs_ready",
                    "k3s_core_ready",
                )
            ),
            "Incomplete audit",
        )
        reviewer = args.reviewer.strip().casefold()
        report.seal(
            args.manifest.parent / "reviews" / (json_digest(reviewer) + ".json"),
            {
                "reviewer": reviewer,
                "manifest_sha256": manifest["sha256"],
                "created_at": utc(),
                "result": "verified_inputs",
            },
        )
    count = report.review_count(args.manifest.parent, manifest["sha256"])
    return {
        "verified": manifest["sha256"],
        "local_inputs": bool(args.data_root),
        "reviews": count,
    }, not args.require_two_reviews or count >= 2


def main():
    args = parser().parse_args()
    try:
        result, ok = run(args)
    except (ValueError, KeyError, TypeError, AttributeError) as exc:
        print(f"Invalid evidence or protocol: {exc}", file=sys.stderr)
        return 1
    except (OSError, subprocess.SubprocessError) as exc:
        print(f"Preflight: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(result, indent=2))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())

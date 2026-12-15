"""Versioned RQ2 measurement rules, independent of RQ1 quality recovery."""

import json
from collections import defaultdict
from datetime import datetime, timedelta
from math import ceil
from pathlib import Path
from statistics import median

PROTOCOL = json.loads(Path(__file__).with_name("rq2-v1.json").read_text())
GROUPS = {v: g for g in PROTOCOL["groups"] for v in g["mttr"] + g["invariants"]}
MILESTONES = ("injected", "detected", "restored", "recovered")
REQUIRED = {"budget", "unique_job", "unique_deployment", "champion", "cleanup"}


def utc(value):
    stamp = datetime.fromisoformat(value)
    if stamp.utcoffset() != timedelta(0):
        raise ValueError("Expected UTC timestamp.")
    return stamp


def interruption(probes):
    """Sampled outage, from first failure through next success. Unresolved gaps are censored."""
    elapsed = 0
    previous = None
    for probe in probes:
        current = utc(probe["at"])
        if previous:
            delta = (current - previous).total_seconds()
            if delta <= 0:
                raise ValueError("Unordered probes.")
            if not previous_ok:
                elapsed += delta
        previous, previous_ok = current, probe["ok"]
    return round(elapsed, 6) if previous and previous_ok else None


def recovery(run):
    if run.outcome == "passed" and run.recovered_at and run.restored_at:
        return (run.recovered_at - run.restored_at).total_seconds()
    return None


def aggregates(runs):
    groups = defaultdict(list)
    for row in runs:
        if not row["warmup"]:
            groups[row["scenario"], row["variant"]].append(row)
    for (scenario, variant), rows in sorted(groups.items()):
        samples = sorted(r["recovery_seconds"] for r in rows if r["recovery_seconds"] is not None)
        yield {
            "scenario": scenario, "variant": variant, "n": len(rows), "valid_samples": len(samples),
            "failures": sum(r["outcome"] == "failed" for r in rows),
            "timeouts": sum(r["outcome"] == "timeout" for r in rows),
            "invariant_violations": sum(sum(not ok for ok in r["invariants"].values()) for r in rows),
            "median_seconds": median(samples) if samples else None,
            "p95_seconds": samples[ceil(.95 * len(samples)) - 1] if samples else None,
        }

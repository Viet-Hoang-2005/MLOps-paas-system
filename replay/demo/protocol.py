"""Protocol consistency and pure examples of the two independent recovery clocks."""

import json
import math
from datetime import datetime, timezone
from statistics import median

from replay.pilot_data import json_digest
from replay.rq1.contracts import ROOT, design_and_lock

V1_SHA256 = "a8028c0d547afd0bb211beb67c8e6188939c8bf2e475d5c164f2133b074a16f3"
V2_SHA256 = "1fdfc3a2581921ffde6757c689f898100ae5839001ec7a521c3b458002786b18"
PROTOCOL_DIGESTS = {1: V1_SHA256, 2: V2_SHA256}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def utc():
    return datetime.now(timezone.utc).isoformat()


def validate(protocol, design, lock):
    require(
        protocol["version"] in PROTOCOL_DIGESTS
        and lock["version"] == 2
        and protocol["design_sha256"] == json_digest(design)
        and protocol["pilot_lock_sha256"] == design["pilot_lock_sha256"],
        "Design or lock mismatch",
    )
    require(
        protocol["pilot_seed"] == 1701
        and 1701 in lock["pilot_seeds"]
        and protocol["benchmark_seeds"] == lock["benchmark_seeds"],
        "Invalid seeds",
    )
    rq1, rq2 = protocol["rq1"], protocol["rq2"]
    require(
        rq1["full_windows"] == 2
        and rq1["same_version"] is True
        and rq1["horizon"] == "episode_end"
        and rq1["invalid_window"] == "reset"
        and rq1["next_onset"] == "close_previous"
        and rq1["onset"] == "error_minus_reference_gt_delta_harm"
        and rq1["recovery"] == "error_minus_reference_lte_delta_keep"
        and rq1["policies"] == [f"B{i}" for i in range(6)],
        "Invalid recovery rule",
    )
    require(
        rq2["warmup"] == 1
        and rq2["duration"] == "recovered_at-restored_at"
        and rq2["p95"] == "nearest_rank"
        and len(rq2["groups"]) == 5
        and all(
            type(rq2[k]) is int and rq2[k] > 0
            for k in (
                "probe_seconds",
                "probe_timeout_seconds",
                "baseline_seconds",
                "followup_seconds",
            )
        ),
        "Invalid measurement",
    )
    variants = set()
    for n, g in enumerate(rq2["groups"], 1):
        names = g["mttr"] + g["invariants"]
        require(
            g["group"] == n
            and g["repeats"] == (20 if n <= 3 else 5)
            and type(g["observe_seconds"]) is int
            and type(g["total_seconds"]) is int
            and 0 < g["observe_seconds"] < g["total_seconds"]
            and g["mttr"]
            and len(set(names) - variants) == len(names),
            "Invalid fault group",
        )
        variants.update(names)
    ops = protocol["operations"]
    budget = ops["aws_budget_usd"]
    require(
        ops["max_heavy_jobs"] == 1
        and (
            budget is None
            or (type(budget) in (int, float) and math.isfinite(budget) and budget > 0)
        ),
        "Invalid operating limits",
    )


def load(version=2):
    design, lock = design_and_lock()
    protocol = json.loads((ROOT / f"demo-protocol-v{version}.json").read_bytes())
    validate(protocol, design, lock)
    require(
        json_digest(protocol) == PROTOCOL_DIGESTS[version],
        "Protocol changed. Publish a reviewed revision.",
    )
    return protocol, design, lock


def recovery(windows, champion, delta_keep):
    """Evaluate one post-onset interval. Caller splits at the next onset."""
    if windows is None:
        return "not_measured", None
    previous = None
    missing = False
    eligible = 0
    for w in windows:
        if not w["full"]:
            previous = None
            continue
        eligible += 1
        version = w["version"]
        if not version or w["increase"] is None or not math.isfinite(w["increase"]):
            missing = True
            previous = None
        elif w["increase"] > delta_keep:
            previous = None
        elif (
            previous
            and previous["version"] == version
            and previous["ordinal"] + 1 == w["ordinal"]
        ):
            return (
                "self_recovered" if version == champion else "recovered_after_update"
            ), w["ordinal"]
        else:
            previous = w
    if missing:
        return "insufficient_data", None
    return ("censored" if eligible < 2 else "not_recovered"), None


def statistics(attempts):
    values = []
    trials = [a for a in attempts if not a.get("warmup")]
    for a in trials:
        keys = ("injected_at", "detected_at", "restored_at", "recovered_at")
        if a["outcome"] != "recovered" or not all(a.get(k) for k in keys):
            continue
        injected, detected, restored, end = times = [
            datetime.fromisoformat(a[k]) for k in keys
        ]
        require(
            all(t.tzinfo == timezone.utc for t in times)
            and injected <= detected <= end
            and injected <= restored <= end,
            "Invalid UTC timeline",
        )
        values.append((end - restored).total_seconds())
    values.sort()
    return {
        "attempts": len(trials),
        "valid": len(values),
        "timeouts": sum(a["outcome"] == "timeout" for a in trials),
        "median": median(values) if values else None,
        "p95": values[math.ceil(0.95 * len(values)) - 1] if values else None,
    }

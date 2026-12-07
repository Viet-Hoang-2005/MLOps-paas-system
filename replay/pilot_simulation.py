"""Offline label supply, verification diagnostics and strict Pilot acceptance."""

import itertools
import math

import numpy as np
import pandas as pd

from replay.pilot_data import stable_hash

VARIANTS = ("stable", "covariate", "hidden_harm", "biased_feedback", "delayed_tight", "no_feedback")
POOLS = ("verify", "train", "gate")
Z95 = 1.959963984540054


def wilson(errors: int, rows: int) -> tuple[float, float]:
    p = errors / rows
    denominator = 1 + Z95**2 / rows
    center = (p + Z95**2 / (2 * rows)) / denominator
    radius = Z95 * math.sqrt(p * (1 - p) / rows + Z95**2 / (4 * rows**2)) / denominator
    return max(0., center - radius), min(1., center + radius)


def newcombe(errors: int, rows: int, ref_errors: int, ref_rows: int) -> tuple[float, float]:
    p, q = errors / rows, ref_errors / ref_rows
    pl, pu = wilson(errors, rows)
    ql, qu = wilson(ref_errors, ref_rows)
    return p - q - math.hypot(p - pl, qu - q), p - q + math.hypot(pu - p, q - ql)


def assignments(ids: list[str], seed: int, design: dict) -> pd.DataFrame:
    """Hash each ID before evaluation and assign a single pool and rank."""
    hashes = {domain: [stable_hash(seed, domain, key) for key in ids]
              for domain in ("pool", "rank", "delay", "shift", "feedback")}
    boundaries = np.cumsum([design["pool_percent"][pool] for pool in POOLS])
    destination = np.searchsorted(boundaries, [value % 100 for value in hashes["pool"]], side="right")
    return pd.DataFrame({
        "pool": np.asarray(POOLS)[destination], "rank": np.array(hashes["rank"], dtype=np.uint64),
        **{domain: np.array(hashes[domain], dtype=np.uint64)
           for domain in ("delay", "shift", "feedback")},
    })


def episode(data: pd.DataFrame, design: dict, variant: str) -> pd.DataFrame:
    frame = data.copy()
    start, end = len(frame) // 4, 3 * len(frame) // 4
    # Same sample IDs and original labels throughout the covariate case.
    # Move more older samples toward the front of the affected period.
    if variant == "covariate":
        segment = frame.iloc[start:end].copy()
        first = segment["older"] & (segment["shift"] % 100 < design["older_priority_percent"])
        frame = pd.concat([frame.iloc[:start], segment.loc[first], segment.loc[~first], frame.iloc[end:]])
    frame = frame.reset_index(drop=True)
    frame["position"] = frame.index
    frame["harm"] = False
    if variant in {"hidden_harm", "delayed_tight", "no_feedback"}:
        frame.loc[start:end - 1, "harm"] = True
        flip = frame["harm"] & ~frame["label"] & ~frame["predicted"] & (
            frame["shift"] % 100 < design["hidden_flip_percent"]
        )
        frame.loc[flip, "label"] = True
    frame["error"] = frame["predicted"] != frame["label"]
    frame["feedback_allowed"] = variant != "no_feedback"
    if variant == "biased_feedback":
        frame["feedback_allowed"] = frame["older"] | (
            frame["feedback"] % 100 >= design["older_priority_percent"]
        )
    return frame


def quotas(frame: pd.DataFrame, candidate: dict, policy: dict, design: dict, factor: float):
    window_size, audit, m1, m2 = (candidate[key] for key in ("window_size", "audit_k", "m1", "m2"))
    windows = math.ceil(len(frame) / window_size)
    collection_percent = design.get("collection_quota_percent", 100)
    demand = {
        "verify": (math.ceil(windows / audit) + 1) * (m1 + m2),
        "train": math.ceil(policy["retrain"]["rows"] * collection_percent / 100),
        "gate": math.ceil(policy["gate"]["rows"] * collection_percent / 100),
    }
    caps = {pool: min(int((frame["pool"] == pool).sum()), int(demand[pool] * factor)) for pool in POOLS}
    return {**caps, "total": sum(caps.values())}


def count(frame: pd.DataFrame) -> dict:
    return {"rows": len(frame), "positive_rows": int(frame["label"].sum())}


def gate_contract(gate: dict, support: dict, deltas: dict) -> str:
    """Exercise the registered Gate limits using paired aggregate results."""
    adequate_rows = support["rows"] >= support["required_rows"]
    adequate_classes = support["required_positives"] <= support["positives"] < support["rows"]
    if not (adequate_rows and adequate_classes):
        return "HOLD"
    if (
        deltas["primary"] < gate["minimum_primary_improvement"]
        or deltas["historical_primary"] < -gate["historical_max_primary_loss"]
        or deltas["historical_recall"] < -gate["historical_max_recall_loss"]
        or deltas["historical_brier"] > gate["historical_max_brier_increase"]
    ):
        return "FAIL"
    return "PASS"


def gate_fixture_outcomes(gate: dict, requirements: dict) -> dict[str, str]:
    support = {
        "rows": requirements["rows"], "positives": requirements["positives"],
        "required_rows": requirements["rows"], "required_positives": requirements["positives"],
    }
    passing = {"primary": .03, "historical_primary": -.005, "historical_recall": -.015, "historical_brier": .005}
    return {
        "paired_improvement": gate_contract(gate, support, passing),
        "too_few_labels": gate_contract(gate, {**support, "rows": support["rows"] - 1}, passing),
        "too_few_positives": gate_contract(gate, {**support, "positives": support["positives"] - 1}, passing),
        "primary_margin": gate_contract(gate, support, {**passing, "primary": .005}),
        "historical_primary": gate_contract(gate, support, {**passing, "historical_primary": -.02}),
        "historical_recall": gate_contract(gate, support, {**passing, "historical_recall": -.05}),
        "historical_brier": gate_contract(gate, support, {**passing, "historical_brier": .02}),
    }


def counts(frame: pd.DataFrame, deadline: int) -> dict:
    return {pool: {
        **count(group := frame.loc[frame["pool"].eq(pool)]),
        "available": count(group.loc[group["available_at"].le(deadline)]),
    } for pool in POOLS}


def open_labels(eligible: pd.DataFrame, limit: int, deadline: int) -> tuple[pd.DataFrame, pd.DataFrame]:
    # Selection and reservation occur before looking at label or delivery state.
    requests = eligible.sort_values(["rank", "sample_id"]).head(limit)
    return requests, requests.loc[requests["available_at"].le(deadline)]


def diagnostic(opened: pd.DataFrame, reference: dict, expected_error: float, policy: dict) -> dict:
    if opened.empty:
        return {"reason": "no_labels", "confirmed_harm": False, "verified_keep": False}
    errors = int(opened["error"].sum())
    gap = abs(expected_error - errors / len(opened))
    low, high = newcombe(errors, len(opened), reference["errors"], reference["rows"])
    positives = int(opened["label"].sum())
    classes = policy["min_positive_labels"] <= positives < len(opened)
    return {
        "errors": errors, "interval": [low, high], "estimator_gap": gap,
        "estimator_disagrees": gap > policy["tau_disagree"], "classes_sufficient": classes,
        "confirmed_harm": classes and low > policy["delta_harm"],
        "verified_keep": classes and high <= policy["delta_keep"] and gap <= policy["tau_disagree"],
    }


def verify_window(window: pd.DataFrame, end: int, total: int, quota: int, candidate: dict,
                  policy: dict, reference: dict) -> dict:
    available = window.loc[window["pool"] == "verify"]
    size = candidate["window_size"]
    first, labels1 = open_labels(available, min(quota, candidate["m1"]), min(total, end + size // 2))
    expected_error = float(window["expected_error"].mean())
    diag = diagnostic(labels1, reference, expected_error, policy)
    second = labels2 = available.iloc[:0]
    # A disagreement requires a second look, even if the first interval indicates harm.
    retry = diag.get("estimator_disagrees", False) or not (diag["confirmed_harm"] or diag["verified_keep"])
    if retry:
        second, labels2 = open_labels(
            available.drop(first.index), min(quota - len(labels1), candidate["m2"]), min(total, end + size),
        )
    opened = pd.concat([labels1, labels2])
    final = diagnostic(opened, reference, expected_error, policy)
    confirmed = final["confirmed_harm"] and (not retry or not labels2.empty)
    return {
        "round1_requested": len(first), "round2_requested": len(second),
        "round1_opened": count(labels1), "round2_opened": count(labels2), "opened": count(opened),
        "first_diagnostic": diag, "final_diagnostic": final,
        "decision": "HARM" if confirmed else "KEEP" if final["verified_keep"] else "HOLD",
    }


def evaluate_episode(frame: pd.DataFrame, variant: str, candidate: dict, policy: dict,
                     design: dict, reference: dict) -> dict:
    frame = frame.copy()
    size, audit = candidate["window_size"], candidate["audit_k"]
    delay_lo, delay_hi = design["feedback_delay_windows"][
        "delayed_tight" if variant == "delayed_tight" else "normal"
    ]
    lo, hi = int(delay_lo * size), int(delay_hi * size)
    frame["available_at"] = frame["position"] + 1 + lo + (frame["delay"] % (hi - lo + 1)).astype(int)
    frame.loc[~frame["feedback_allowed"], "available_at"] = len(frame) + 1
    factor = {"no_feedback": 0, "delayed_tight": design["tight_quota_factor"]}.get(variant, 1)
    caps = quotas(frame, candidate, policy, design, factor)
    used = dict.fromkeys(POOLS, 0)
    windows = []
    harm_confirmed = False
    for ordinal, start in enumerate(range(0, len(frame), size), start=1):
        window = frame.iloc[start:start + size]
        end = start + len(window)
        result = {
            "ordinal": ordinal, "full": len(window) == size, "injected_harm_rows": int(window["harm"].sum()),
            **count(window), "pools": counts(window, min(len(frame), end + size)), "verification": None,
            "older_rows": int(window["older"].sum()), "error_rate": float(window["error"].mean()),
        }
        # The hidden change is checked through audit; no trigger uses ground truth.
        if result["full"] and ordinal % audit == 0:
            result["verification"] = verify_window(window, end, len(frame), caps["verify"] - used["verify"],
                                                    candidate, policy, reference)
            used["verify"] += result["verification"]["opened"]["rows"]
            harm_confirmed |= result["verification"]["decision"] == "HARM"
        windows.append(result)
    collection = {}
    for pool, goal in (("train", policy["retrain"]), ("gate", policy["gate"])):
        possible = frame.loc[frame["pool"].eq(pool)]
        requested, opened = open_labels(possible, caps[pool] if harm_confirmed else 0, len(frame))
        used[pool] = len(opened)
        collection[pool] = {
            "requested": len(requested), "opened": count(opened),
            "sufficient": len(opened) >= goal["rows"] and goal["positives"] <= int(opened["label"].sum()) < len(opened),
        }
    decision = "READY_FOR_RETRAIN" if harm_confirmed and all(row["sufficient"] for row in collection.values()) else "HOLD"
    return {
        "variant": variant, **count(frame), "full_windows": sum(w["full"] for w in windows),
        "pools": counts(frame, len(frame)), "quota": caps, "used": {**used, "total": sum(used.values())},
        "windows": windows, "harm_confirmed": harm_confirmed, "collection": collection, "decision": decision,
    }


def run_grid(data: pd.DataFrame, design: dict, policy: dict, reference: dict) -> list[dict]:
    candidates = [
        {"window_size": size, "audit_k": audit, "m1": m1, "m2": m2, "runs": []}
        for size, audit, (m1, m2) in itertools.product(
            policy["window_sizes"], design["audit_windows"], policy["verify_batches"],
        )
    ]
    for seed in design["pilot_seeds"]:
        cohort = pd.concat([data, assignments(data["sample_id"].tolist(), seed, design)], axis=1)
        for variant in VARIANTS:
            frame = episode(cohort, design, variant)
            for candidate in candidates:
                candidate["runs"].append({
                    "seed": seed, **evaluate_episode(frame, variant, candidate, policy, design, reference),
                })
    return candidates


def failures(cases: list[dict], design: dict) -> list[str]:
    failed = []
    cases_by_key = {(row["seed"], row["variant"]): row for row in cases}
    if len(cases) != len(cases_by_key) or set(cases_by_key) != set(itertools.product(design["pilot_seeds"], VARIANTS)):
        return ["missing_or_duplicate_runs"]
    for row in cases:
        variant = row["variant"]
        prefix = f"{row['seed']}/{variant}"
        if row["full_windows"] < design["minimum_full_windows"]:
            failed.append(f"{prefix}:insufficient_full_windows")
        if any(row["used"][key] > row["quota"][key] for key in (*POOLS, "total")):
            failed.append(f"{prefix}:quota_exceeded")
        if variant == "stable" and not any(
            w["verification"] and w["verification"]["opened"]["rows"] for w in row["windows"]
        ):
            failed.append(f"{prefix}:no_completed_audit")
        if variant == "hidden_harm" and row["decision"] != "READY_FOR_RETRAIN":
            failed.append(f"{prefix}:insufficient_harm_evidence_or_train_gate_labels")
        if variant in {"no_feedback", "delayed_tight"} and row["decision"] != "HOLD":
            failed.append(f"{prefix}:unsafe_retrain")
    return failed


def select_candidate(candidates: list[dict], design: dict) -> dict | None:
    viable = [entry for entry in candidates if not failures(entry["runs"], design)]
    if not viable:
        return None
    picked = min(viable, key=lambda entry: (
        sum(row["quota"]["total"] for row in entry["runs"] if row["variant"] == "hidden_harm"),
        entry["window_size"], entry["audit_k"], entry["m1"], entry["m2"],
    ))
    normal = [row for row in picked["runs"] if row["variant"] == "hidden_harm"]
    return {
        **{key: picked[key] for key in ("window_size", "audit_k", "m1", "m2")},
        "nominal_pilot_quota_by_seed": {str(row["seed"]): row["quota"] for row in normal},
    }

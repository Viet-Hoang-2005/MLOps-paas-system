"""Pure statistics shared by Continuous Training and offline Replay."""

import hashlib
import json
import math
from collections import Counter

POOLS = ("verify", "train", "gate")
VERSION = "ct-statistics-v1"


def canonical_json(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode()


def stable_hash(seed, domain, key):
    return int.from_bytes(hashlib.sha256(canonical_json([seed, domain, key])).digest()[:8], "big")


def pool_and_rank(seed, key, percentages):
    bucket = stable_hash(seed, "pool", key) % 100
    for pool in POOLS:
        if bucket < percentages[pool]:
            return pool, stable_hash(seed, "rank", key)
        bucket -= percentages[pool]
    raise ValueError("Pool percentages must sum to 100.")


def wilson(errors, rows, z=1.959963984540054):
    p = errors / rows
    denominator = 1 + z**2 / rows
    center = (p + z**2 / (2 * rows)) / denominator
    radius = z * math.sqrt(p * (1 - p) / rows + z**2 / (4 * rows**2)) / denominator
    return max(0.0, center - radius), min(1.0, center + radius)


def newcombe(errors, rows, ref_errors, ref_rows):
    p, q = errors / rows, ref_errors / ref_rows
    pl, pu = wilson(errors, rows)
    ql, qu = wilson(ref_errors, ref_rows)
    return p - q - math.hypot(p - pl, qu - q), p - q + math.hypot(pu - p, q - ql)


def cbpe_error(probabilities, threshold):
    return math.fsum(1 - p if p >= threshold else p for p in probabilities) / len(probabilities)


def fit_atc(calibration, decision_threshold):
    """Use labeled calibration rows only. Break ties toward the higher threshold."""
    counts = Counter(max(p, 1 - p) for p, _ in calibration)
    correct = sum((p >= decision_threshold) == label for p, label in calibration)
    thresholds = [(math.nextafter(1.0, math.inf), 0)]
    cumulative = 0
    for confidence in sorted(counts, reverse=True):
        cumulative += counts[confidence]
        thresholds.append((confidence, cumulative))
    return min(thresholds, key=lambda pair: (abs(pair[1] - correct), -pair[0]))[0]


def atc_error(probabilities, atc_threshold):
    return sum(max(p, 1 - p) < atc_threshold for p in probabilities) / len(probabilities)


def verify_error(errors, rows, positives, reference, estimated_error, policy):
    """Evaluate revealed labels at the currently deployed decision threshold."""
    if not rows:
        return {"decision": "HOLD", "reason": "no_labels"}
    low, high = newcombe(errors, rows, reference["errors"], reference["rows"])
    disagreement = None if estimated_error is None else abs(estimated_error - errors / rows)
    if not policy["min_positive_labels"] <= positives < rows:
        decision, reason = "HOLD", "insufficient_classes"
    elif low > policy["delta_harm"]:
        decision, reason = "HARM", "confirmed_harm"
    elif high <= policy["delta_keep"] and (disagreement is None or disagreement <= policy["tau_disagree"]):
        decision, reason = "KEEP", "verified_keep"
    else:
        decision, reason = "HOLD", "inconclusive"
    return {"decision": decision, "reason": reason, "interval": [low, high], "disagreement": disagreement}


def decide_b4(*, due, round_number, evidence, new_labels, can_request, policy):
    """Choose the next verification action. The caller owns the budget and labels."""
    if not round_number:
        if not due:
            return "KEEP", "monitoring"
        return ("REQUEST_LABELS", "round_one") if can_request else ("HOLD", "verify_budget_or_pool_exhausted")
    disagreement = evidence.get("disagreement")
    needs_second = evidence["decision"] == "HOLD" or (
        disagreement is not None and disagreement > policy["tau_disagree"]
    )
    if round_number == 1 and needs_second:
        return ("REQUEST_LABELS", "round_two") if can_request else ("HOLD", "second_round_unavailable")
    if round_number == 2 and not new_labels:
        return "HOLD", "second_round_no_feedback"
    return evidence["decision"], evidence["reason"]


def verdict(result, limits):
    status = result.get("status")
    if status in {"hold", "error"}:
        return status, str(result.get("reason", "gate_result_unavailable"))[:100]
    if status != "scored":
        raise ValueError("Unrecognized Gate status.")
    for role in ("gate", "historical_holdout"):
        for side in ("candidate", "champion"):
            values = result[role][side]
            if any(not math.isfinite(values[key]) or not 0 <= values[key] <= 1 for key in ("primary", "recall", "fnr", "brier")):
                raise ValueError("Gate metric is outside its valid range.")
    scored, history = result["gate"], result["historical_holdout"]
    candidate, champion = history["candidate"], history["champion"]
    checks = {
        "minimum_primary_improvement": scored["candidate"]["primary"] - scored["champion"]["primary"],
        "historical_max_primary_loss": champion["primary"] - candidate["primary"],
        "historical_max_recall_loss": champion["recall"] - candidate["recall"],
        "historical_max_brier_increase": candidate["brier"] - champion["brier"],
    }
    for key, value in checks.items():
        limit = limits[key]
        if math.isclose(value, limit, rel_tol=0, abs_tol=1e-12):
            continue
        if (value < limit if key == "minimum_primary_improvement" else value > limit):
            return "fail", key
    return "pass", "gate_passed"

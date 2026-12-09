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

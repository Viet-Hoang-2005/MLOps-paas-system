"""Evaluator-only scoring of future predictions. Never return per-sample outcomes."""

import json
import math
import sys
from pathlib import Path

import numpy as np

from replay.demo.protocol import require
from replay.rq1.evaluator import Evaluator
from replay.rq1.quality import quality


def score(evaluator, update):
    manifest = evaluator.manifest
    first = update["promote_tick"]
    version = update["version"]
    threshold = update["threshold"]
    require(
        update["manifest_sha256"] == manifest["sha256"]
        and type(first) is int
        and 0 <= first <= len(evaluator.frame)
        and version
        and version != manifest["policy"]["champion"]["model_sha256"]
        and math.isfinite(threshold)
        and 0 <= threshold <= 1,
        "Invalid promotion identity or decision threshold.",
    )
    predictions = update["predictions"]
    ids = evaluator.frame["sample_id"].tolist()
    require(
        set(predictions) <= set(ids[first:]), "Unexpected or pre-promotion prediction."
    )
    results = []
    for window in manifest["windows"]:
        start, end = window["start"], window["end"]
        if end <= first:
            continue
        rows = [predictions.get(key) for key in ids[start:end]]
        error = None
        if start >= first and all(row and row["version"] == version for row in rows):
            probabilities = np.array([row["probability"] for row in rows], dtype=float)
            require(
                np.all((0 <= probabilities) & (probabilities <= 1)),
                "Invalid probability.",
            )
            labels = evaluator.labels["label"].iloc[start:end].to_numpy()
            error = quality(
                labels, probabilities, threshold, manifest["policy"]["gate"]["metric"]
            )["error"]
        results.append({"ordinal": window["ordinal"], "error": error})
    return results


if __name__ == "__main__":
    public, restricted, policy = sys.argv[1:]
    evaluator = Evaluator(Path(public), Path(restricted), policy, None)
    json.dump(score(evaluator, json.load(sys.stdin)), sys.stdout, allow_nan=False)

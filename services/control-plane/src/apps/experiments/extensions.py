"""Validate sealed v2 supplemental rows before making them visible to HTTP clients."""

import math
from statistics import mean

from replay.demo.protocol import require
from replay.rq1.report import PAIR_METRICS

GROUP_FIELDS = set(
    "episode policy ablation source attribute group n metric champion candidate status small_n_threshold threshold_source".split()
)
ABLATION_FIELDS = set(
    "model scenario variant ablation source metric paired_seeds full ablated difference status".split()
)


def source_for(scope):
    return "simulated" if scope == "fixture" else scope


def attach_groups(cells, groups, scope):
    by_key = {(c["episode"], c["policy"], c["ablation"]): c for c in cells}
    seen = set()
    for row in groups:
        key = row["episode"], row["policy"], row["ablation"]
        identity = (*key, row["attribute"], row["group"], row["metric"])
        n = row["n"]
        values = (row["champion"], row["candidate"])
        threshold, source = row["small_n_threshold"], row["threshold_source"]
        require(
            set(row) == GROUP_FIELDS
            and row["source"] == source_for(scope)
            and row["attribute"] in {"age", "gender", "medical_specialty"}
            and isinstance(row["group"], str)
            and len(row["group"]) <= 256
            and row["metric"]
            in {"balanced_accuracy", "recall", "false_negative_rate", "false_positive_rate", "selection_rate"}
            and row["status"] in {"ok", "missing_group", "insufficient_data"}
            and key in by_key
            and identity not in seen
            and type(n) is int
            and n >= 0
            and (n or values == (None, None))
            and all(value is None or (type(value) in (float, int) and 0 <= value <= 1) for value in values)
            and (
                (threshold is None and source is None)
                or (
                    type(threshold) is int
                    and threshold > 0
                    and isinstance(source, str)
                    and 0 < len(source.strip()) <= 256
                )
            ),
            "Invalid subgroup row.",
        )
        seen.add(identity)
        by_key[key]["subgroups"].append(row)


def ablation_rows(cells, rows, scope, design):
    arms = {
        (c["scenario"], c["variant"], c["ablation"], c["seed"]): c
        for c in cells
        if c["model"] == "baf-mlp" and c["policy"] == "B4"
    }
    seen = set()
    for row in rows:
        scenario, variant, name, metric = (row[k] for k in ("scenario", "variant", "ablation", "metric"))
        key = (scenario, variant, name, metric)
        seeds = row["paired_seeds"]
        values = row["full"], row["ablated"], row["difference"]
        require(
            set(row) == ABLATION_FIELDS
            and row["model"] == "baf-mlp"
            and row["source"] == source_for(scope)
            and variant in design["scenarios"]["baf-mlp"][scenario]
            and name in design["ablations"]
            and metric in PAIR_METRICS
            and key not in seen
            and isinstance(seeds, list)
            and all(type(seed) is int for seed in seeds)
            and seeds == sorted(set(seeds)),
            "Invalid ablation row.",
        )
        seen.add(key)
        if seeds:
            full, ablated = ([arms[scenario, variant, arm, seed][metric] for seed in seeds] for arm in (None, name))
            require(
                row["status"] in {"ok", "partial"}
                and None not in full + ablated
                and all(
                    type(value) in (int, float) and math.isclose(value, expected, abs_tol=1e-12)
                    for value, expected in zip(
                        values, (mean(full), mean(ablated), mean(full) - mean(ablated)), strict=True
                    )
                ),
                "Ablation differs from its paired seeds.",
            )
        else:
            require(row["status"] == "unavailable" and values == (None, None, None), "Unpaired ablation has values.")
        yield {**row, "comparison": "B4"}

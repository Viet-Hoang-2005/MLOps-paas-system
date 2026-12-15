"""Aggregate the locked benchmark, including cells without a usable estimate."""

from statistics import mean, stdev

from replay.rq1.contracts import POLICIES, design_and_lock, variants
from replay.rq1.report import PAIR_METRICS, rate

METRICS = PAIR_METRICS + (
    "train",
    "promote",
    "gate_failed",
    "gate_rejection_rate",
    "verify_positives",
    "train_positives",
    "gate_positives",
)


def evidence_counts(result):
    gates = sum(event["action"] == "GATE" for event in result["decisions"])
    return {
        "gates": gates,
        "gate_rejection_rate": rate(result["metrics"]["gate_failed"], gates),
        "recovery": None,
        **{
            f"{method}_windows": sum(w[method] is not None for w in result["evidence"])
            for method in ("cbpe", "atc")
        },
    }


def ablation_row(dims, ablation, metric, full, values, delta):
    seeds = delta["seeds"]
    status = "partial" if delta["missing_seeds"] else "ok"
    return {
        **dims,
        "ablation": ablation,
        "metric": metric,
        "source": "benchmark",
        "paired_seeds": seeds,
        "full": mean(full[s][metric] for s in seeds) if seeds else None,
        "ablated": mean(values[s] for s in seeds) if seeds else None,
        "difference": delta["mean"],
        "status": status if seeds else "unavailable",
    }


def tables(rows):
    design, lock = design_and_lock()
    seeds = lock["benchmark_seeds"]
    cells, manifests = {}, {}
    for row in rows:
        episode = row["episode"]
        key = episode, row["policy"], row["ablation"]
        if row["scope"] != "benchmark" or key in cells:
            raise ValueError("Expected unique benchmark cells.")
        if row["status"] == "COMPLETED":
            digest = row["manifest_sha256"]
            if manifests.setdefault(episode, digest) != digest:
                raise ValueError("Paired policies must use the same manifest.")
        cells[key] = row

    inventory, means, differences, ablations = [], [], [], []

    def stats(values):
        return {
            "seeds": sorted(values),
            "missing_seeds": sorted(set(seeds) - values.keys()),
            "n": len(values),
            "mean": mean(values.values()) if values else None,
            "sd": stdev(values.values()) if len(values) > 1 else None,
        }

    for model in design["scenarios"]:
        policies = [(p, None) for p in POLICIES]
        if model == "baf-mlp":
            policies.extend(("B4", a) for a in design["ablations"])
        for scenario, variant in variants(design, model):
            dims = {"model": model, "scenario": scenario, "variant": variant}
            episodes = {s: f"{model}/{s}/{scenario}/{variant}" for s in seeds}
            full = {s: cells.get((ep, "B4", None), {}) for s, ep in episodes.items()}
            for policy, ablation in policies:
                selection = {"policy": policy, "ablation": ablation}
                group = {}
                for seed, ep in episodes.items():
                    row = cells.pop((ep, policy, ablation), None)
                    if row is None:
                        row = {
                            "episode": ep,
                            "status": "MISSING",
                            "reason": "Absent from run indexes",
                        }
                    inventory.append(
                        {
                            **dims,
                            **selection,
                            "seed": seed,
                            "oracle": policy == "B5",
                            "atc_baseline": policy == "B2-ATC",
                            "primary_metric": lock["models"][model]["gate"]["metric"],
                            "simulated_clock": True,
                            **row,
                        }
                    )
                    if row["status"] == "COMPLETED":
                        group[seed] = row
                for metric in METRICS:
                    identity = {**dims, **selection, "metric": metric}
                    values = {
                        s: r[metric]
                        for s, r in group.items()
                        if r.get(metric) is not None
                    }
                    means.append({**identity, **stats(values)})
                    if policy == "B4" and not ablation:
                        continue
                    pairs = {
                        s: full[s][metric] - v
                        for s, v in values.items()
                        if full[s].get(metric) is not None
                    }
                    delta = stats(pairs)
                    differences.append({**identity, **delta})
                    if ablation and metric in PAIR_METRICS:
                        ablations.append(
                            ablation_row(dims, ablation, metric, full, values, delta)
                        )
    if cells:
        raise ValueError("Unexpected benchmark dimensions.")
    return inventory, means, differences, ablations

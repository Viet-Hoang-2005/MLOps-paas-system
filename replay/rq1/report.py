"""Aggregate RQ1 decisions and pair policy results by the exact sealed episode."""

import csv
import json
from itertools import groupby
from statistics import mean, stdev

from models.dataset_snapshot import sha256
from replay.pilot_data import write_json


def rate(numerator, denominator):
    return numerator / denominator if denominator else None


def detection(truth, evidence, decisions):
    by_window = {window["ordinal"]: window for window in evidence}
    triggers = [entry for entry in decisions if entry["action"] == "TRIGGER"]
    stable = {window["ordinal"] for window in truth if not window["harm"]}
    false = stable & {entry["window"] for entry in triggers}
    periods = []
    for harmful, group in groupby(truth, key=lambda window: window["harm"]):
        if not harmful:
            continue
        ordinals = {window["ordinal"] for window in group}
        start = by_window[min(ordinals)]["start"]
        first = next((entry for entry in triggers if entry["window"] in ordinals), None)
        train = next(
            (
                entry
                for entry in decisions
                if entry["action"] == "TRAIN" and entry["window"] in ordinals
            ),
            None,
        )
        promote = next(
            (
                entry
                for entry in decisions
                if entry["action"] == "PROMOTE" and entry["window"] in ordinals
            ),
            None,
        )
        periods.append(
            {
                "first_window": min(ordinals),
                "last_window": max(ordinals),
                "detected": first is not None,
                "trigger_delay_ticks": first["tick"] - start if first else None,
                "train_delay_ticks": train["tick"] - start if train else None,
                "promote_delay_ticks": promote["tick"] - start if promote else None,
                "recovery": "not_measured",
            }
        )
    detected = sum(period["detected"] for period in periods)
    return {
        "degraded_segments": len(periods),
        "detected_segments": detected,
        "detection_rate": rate(detected, len(periods)),
        "missed_degradation_rate": rate(len(periods) - detected, len(periods)),
        "stable_windows": len(stable),
        "false_trigger_windows": len(false),
        "false_trigger_rate": rate(len(false), len(stable)),
        "segments": periods,
        "triggers": len(triggers),
        "ready_for_retrain": sum(
            entry["action"] == "READY_FOR_RETRAIN" for entry in decisions
        ),
        "train": sum(entry["action"] == "TRAIN" for entry in decisions),
        "gate_failed": sum(
            entry["action"] == "GATE" and entry["reason"] == "FAIL"
            for entry in decisions
        ),
        "promote": sum(entry["action"] == "PROMOTE" for entry in decisions),
        **{
            f"{method}_mae": mean(
                abs(by_window[window["ordinal"]][method] - window["error"])
                for window in truth
                if by_window[window["ordinal"]][method] is not None
            )
            if any(row[method] is not None for row in evidence)
            else None
            for method in ("cbpe", "atc")
        },
    }


PAIR_METRICS = (
    "detection_rate",
    "false_trigger_rate",
    "missed_degradation_rate",
    "cbpe_mae",
    "atc_mae",
    "verify_opened",
    "train_opened",
    "gate_opened",
    "primary",
    "triggers",
    "ready_for_retrain",
)


def cell(result):
    return {
        **{
            key: result[key]
            for key in (
                "episode",
                "scope",
                "model",
                "scenario",
                "variant",
                "seed",
                "policy",
                "ablation",
                "manifest_sha256",
                "design_sha256",
            )
        },
        "status": "COMPLETED",
        **{key: value for key, value in result["metrics"].items() if key != "segments"},
        **{
            f"{pool}_{measure}": counts[key]
            for pool, counts in result["labels_opened"].items()
            for measure, key in (("opened", "rows"), ("positives", "positives"))
        },
        "primary": result["evaluation"]["overall"]["primary"],
        "brier": result["evaluation"]["overall"]["brier"],
        "evaluation_wall_seconds": result.get("timing", {}).get(
            "evaluation_wall_seconds"
        ),
    }


def paired(cells):
    baselines = {
        (row["scope"], row["episode"], row["manifest_sha256"]): row
        for row in cells
        if row["policy"] == "B4" and row["ablation"] is None
    }
    groups = {}
    for row in cells:
        b4 = baselines.get((row["scope"], row["episode"], row["manifest_sha256"]))
        if not b4 or row is b4:
            continue
        group = (
            row["scope"],
            row["model"],
            row["scenario"],
            row["variant"],
            row["policy"],
            row["ablation"],
        )
        for metric in PAIR_METRICS:
            if b4[metric] is not None and row[metric] is not None:
                groups.setdefault((*group, metric), []).append(
                    (row["seed"], b4[metric] - row[metric])
                )
    columns = (
        "scope",
        "model",
        "scenario",
        "variant",
        "comparison",
        "ablation",
        "metric",
    )
    return [
        {
            **dict(zip(columns, group, strict=True)),
            "paired_seeds": sorted(seed for seed, _ in values),
            "mean_b4_minus_comparison": mean(delta for _, delta in values),
            "sd_b4_minus_comparison": stdev(delta for _, delta in values)
            if len(values) > 1
            else None,
        }
        for group, values in sorted(
            groups.items(), key=lambda pair: tuple(str(value) for value in pair[0])
        )
    ]


def summarize(input_paths, output, *, official=False):
    cells, blocked = {}, {}
    subgroups, counts = [], {}
    if official:
        from replay.rq1.official import evidence_counts, tables

    for path in input_paths:
        index = json.loads(path.read_bytes())
        for entry in index["cells"]:
            key = (entry["scope"], entry["episode"], entry["policy"], entry["ablation"])
            if official and (key in cells or key in blocked):
                raise ValueError("Duplicate official cell.")
            if entry["status"] == "BLOCKED":
                blocked[key] = entry
                continue
            result_path = path.parent / entry["result"]
            if (
                not result_path.resolve().is_relative_to(path.parent.resolve())
                or sha256(result_path) != entry["result_sha256"]
            ):
                raise ValueError(
                    "RQ1 result path or checksum differs from the run index."
                )
            result = json.loads(result_path.read_bytes())
            timing_path = result_path.with_name("timing.json")
            if timing_path.is_file():
                result["timing"] = json.loads(timing_path.read_bytes())
            row = cell(result)
            if official:
                if any(
                    entry[k] != row[k]
                    for k in (
                        "scope",
                        "episode",
                        "policy",
                        "ablation",
                        "manifest_sha256",
                        "status",
                    )
                ):
                    raise ValueError("Run index does not match the scored cell.")
                counts[key] = evidence_counts(result)
                if row["model"] == "diabetes-logreg" and row["policy"] == "B0":
                    subgroups.extend(
                        dict(
                            group,
                            episode=row["episode"],
                            policy="B0",
                            ablation=None,
                            source=row["scope"],
                        )
                        for group in result["evaluation"]["subgroups"]
                    )
            key = (row["scope"], row["episode"], row["policy"], row["ablation"])
            if key in cells and any(
                cells[key][field] != value
                for field, value in row.items()
                if field != "evaluation_wall_seconds"
            ):
                raise ValueError(
                    "Conflicting RQ1 reports for the same scope, episode and policy."
                )
            cells[key] = row
    completed = [cells[key] for key in sorted(cells, key=str)]
    rows = completed + [
        blocked[key] for key in sorted(blocked.keys() - cells.keys(), key=str)
    ]
    report = {"version": 1, "cells": rows, "paired": paired(completed)}
    exports = {"cells": rows, "paired": report["paired"]}
    if official:
        inventory, means, differences, ablations = tables(
            [{**row, **counts[key]} for key, row in cells.items()]
            + list(blocked.values())
        )
        report.update(version=2, subgroups=subgroups, ablations=ablations)
        exports.update(inventory=inventory, means=means, differences=differences)
    write_json(output / "summary.json", report)
    for name, contents in exports.items():
        with (output / f"{name}.csv").open("w", encoding="utf-8", newline="") as stream:
            writer = csv.DictWriter(
                stream, fieldnames=sorted({key for row in contents for key in row})
            )
            writer.writeheader()
            writer.writerows(contents)
    return report

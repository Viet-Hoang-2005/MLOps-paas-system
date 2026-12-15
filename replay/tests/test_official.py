import pandas as pd
import pytest


def test_subgroups_mark_missing_and_undefined_rates():
    from replay.rq1.quality import subgroup_scores

    frame = pd.DataFrame(
        {
            "age": ["young", "young", "old", "old"],
            "gender": ["a", "a", "b", "b"],
            "medical_specialty": ["?", "", "Missing", None],
        }
    )
    rows = subgroup_scores(frame, [0, 1, 0, 0], [0, 0, 1, 0])
    by_key = {(r["attribute"], r["group"], r["metric"]): r for r in rows}
    missing = by_key["medical_specialty", "Missing", "balanced_accuracy"]
    assert missing["n"] == 4 and missing["status"] == "missing_group"
    assert missing["champion"] == 1 / 3 and missing["candidate"] is None
    assert by_key["age", "young", "false_negative_rate"]["champion"] == 1
    assert by_key["gender", "b", "false_positive_rate"]["champion"] == 0.5
    for metric in ["balanced_accuracy", "recall", "false_negative_rate"]:
        row = by_key["age", "old", metric]
        assert row["status"] == "insufficient_data" and row["champion"] is None
    assert all("label" not in row and "sample_id" not in row for row in rows)


def test_official_tables_count_all_cells_and_pair_only_shared_seeds():
    from replay.rq1.official import tables

    rows = []
    for seed, ablation, value in [
        (2101, None, 1),
        (2102, None, 0),
        (2101, "no-audit", 0),
    ]:
        rows.append(
            {
                "scope": "benchmark",
                "episode": f"baf-mlp/{seed}/S3/age",
                "policy": "B4",
                "ablation": ablation,
                "status": "COMPLETED",
                "manifest_sha256": str(seed),
                "detection_rate": value,
            }
        )
    rows.append(
        {
            "scope": "benchmark",
            "episode": "baf-mlp/2103/S3/age",
            "policy": "B4",
            "ablation": None,
            "status": "BLOCKED",
            "reason": "not qualified",
        }
    )
    inventory, means, differences, ablations = tables(rows)
    assert len(inventory) == 630
    assert sum(r["status"] == "MISSING" for r in inventory) == 626
    assert sum(r["status"] == "BLOCKED" for r in inventory) == 1
    full = next(
        r
        for r in means
        if r["metric"] == "detection_rate" and r["seeds"] == [2101, 2102]
    )
    assert full["mean"] == 0.5 and full["sd"] == pytest.approx(0.5**0.5)
    assert full["missing_seeds"] == [2103]
    partial = next(r for r in ablations if r["status"] == "partial")
    assert partial["paired_seeds"] == [2101]
    assert (partial["full"], partial["ablated"], partial["difference"]) == (1, 0, 1)
    assert any(r["mean"] == 1 and r["sd"] is None for r in differences)
    assert all(
        r["paired_seeds"] == [] and r["full"] is r["ablated"] is r["difference"] is None
        for r in ablations
        if r["status"] == "unavailable"
    )
    rows[2]["manifest_sha256"] = "changed"
    with pytest.raises(ValueError, match="manifest"):
        tables(rows)


def test_official_summary_preserves_legacy_projection(tmp_path):
    from replay.pilot_data import write_json
    from replay.rq1.report import summarize

    blocked = {
        "scope": "benchmark",
        "episode": "baf-mlp/2101/S2/variant-IV",
        "policy": "B4",
        "ablation": None,
        "status": "BLOCKED",
        "reason": "not qualified",
    }
    index = tmp_path / "run-index.json"
    write_json(index, {"version": 1, "cells": [blocked]})
    legacy = summarize([index], tmp_path / "v1")
    assert set(legacy) == {"version", "cells", "paired"}
    current = summarize([index], tmp_path / "v2", official=True)
    assert current["version"] == 2 and current["subgroups"] == []
    assert len(current["ablations"]) == 14 * 4 * 11
    for table in ("cells", "paired"):
        assert current[table] == legacy[table]
        assert (tmp_path / "v2" / f"{table}.csv").read_bytes() == (
            tmp_path / "v1" / f"{table}.csv"
        ).read_bytes()
    for table in ("inventory", "means", "differences"):
        assert (tmp_path / "v2" / f"{table}.csv").is_file()
    with pytest.raises(ValueError, match="Duplicate"):
        summarize([index, index], tmp_path / "duplicate", official=True)


def test_official_denominators_distinguish_unmeasured_from_zero():
    from replay.rq1.official import evidence_counts

    result = {
        "decisions": [{"action": "READY_FOR_RETRAIN"}],
        "metrics": {"gate_failed": 0},
        "evidence": [{"cbpe": 0, "atc": None}, {"cbpe": 0.2, "atc": 0.4}],
    }
    assert evidence_counts(result) == {
        "gates": 0,
        "gate_rejection_rate": None,
        "cbpe_windows": 2,
        "atc_windows": 1,
        "recovery": None,
    }
    result["decisions"].append({"action": "GATE"})
    assert evidence_counts(result)["gate_rejection_rate"] == 0

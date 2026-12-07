import copy
import json

import numpy as np
import pandas as pd
import pytest

from models.dataset_snapshot import ROLES, canonical_json, seal
from replay import pilot
from replay.pilot_data import (
    PILOT_FILES,
    json_digest,
    prepare,
    read_csv,
    verify_bundle,
    write_json,
)
from replay.pilot_simulation import (
    VARIANTS,
    assignments,
    evaluate_episode,
    gate_fixture_outcomes,
    newcombe,
    select_candidate,
)


@pytest.fixture
def design():
    return pilot.read_design(pilot.DESIGN)


def make_snapshot(tmp_path, model, design):
    group = "month" if model == "baf-mlp" else "patient_nbr"
    schema = tmp_path / "schema.json"
    schema.write_text('{"feature_order":["feature"]}', encoding="utf-8")
    parts = {
        role: pd.DataFrame({
            "sample_id": [f"{role}-{i:03}" for i in range(100)],
            group: [str(6 + i // 50) if group == "month" else f"{role}-{i // 2:03}" for i in range(100)],
            "feature": ["001"] * 100,
            "Label": ["neg", "pos"] * 50,
        })
        for role in ROLES
    }
    return seal(
        tmp_path / "source", source={"dataset": design["models"][model]["dataset"], "sha256": "fixture"},
        partitions=parts, schema_path=schema, seed=42, recipe="fixture",
        metadata_columns=[group], positive_label="pos",
    )


@pytest.mark.parametrize("model", ["baf-mlp", "diabetes-logreg"])
def test_split_is_repeatable_and_isolates_benchmark(tmp_path, model, design):
    snapshot = make_snapshot(tmp_path, model, design)
    isolated, restricted = tmp_path / "pilot", tmp_path / "benchmark"
    result = prepare(model, snapshot, isolated, restricted, design)
    assert result == prepare(model, snapshot, isolated, restricted, design)
    manifest = verify_bundle(isolated, "pilot", PILOT_FILES)
    assert manifest["partitions"]["replay"]["positive_rows"] is None
    assert manifest["partitions"]["historical_holdout"]["positive_rows"] is None
    assert "historical_holdout.csv" not in manifest["files"]
    a, b = [read_csv(folder / "replay.metadata.csv") for folder in (isolated, restricted)]
    assert len(a) == 20 and len(b) == 80
    assert set(a["sample_id"]).isdisjoint(b["sample_id"])
    assert a["order"].astype(int).is_monotonic_increasing
    if model == "diabetes-logreg":
        assert set(a["patient_nbr"]).isdisjoint(b["patient_nbr"])
    else:
        assert a["month"].value_counts().to_dict() == {"6": 10, "7": 10}
    assert read_csv(isolated / "replay_features.csv")["feature"].eq("001").all()

    (restricted / "replay_labels.csv").unlink()
    assert verify_bundle(isolated, "pilot", PILOT_FILES) == manifest
    (isolated / "replay_labels.csv").write_text("changed", encoding="utf-8")
    with pytest.raises(ValueError, match="checksum mismatch"):
        verify_bundle(isolated, "pilot", PILOT_FILES)


def test_rejects_overlapping_split_paths(tmp_path, design):
    snapshot = make_snapshot(tmp_path, "baf-mlp", design)
    with pytest.raises(ValueError, match="separate directories"):
        prepare("baf-mlp", snapshot, tmp_path / "pilot", tmp_path / "pilot" / "benchmark", design)


def test_rank_is_stable_across_input_order_and_uses_unique_pools(design):
    ids = ["id-a", "id-b", "id-c"]
    first = assignments(ids, 1701, design)
    second = assignments(list(reversed(ids)), 1701, design).iloc[::-1].reset_index(drop=True)
    pd.testing.assert_frame_equal(first, second)
    assert set(first["pool"]) <= {"verify", "train", "gate"}


def test_newcombe_zero_errors_has_nonzero_uncertainty():
    low, high = newcombe(0, 100, 0, 100)
    assert low < 0 < high
    assert high == pytest.approx(-low)


@pytest.mark.parametrize("variant", ["stable", "delayed_tight", "no_feedback"])
def test_verify_guards_and_tight_quota_never_trigger_without_support(design, variant):
    size = 100
    rows = pd.DataFrame({
        "sample_id": [str(i) for i in range(3 * size)], "rank": np.arange(3 * size),
        "pool": ["verify", "train", "gate"] * size, "delay": np.zeros(3 * size, dtype=np.uint64),
        "label": False, "harm": False, "error": False, "expected_error": .04, "older": False,
        "position": np.arange(3 * size), "feedback_allowed": variant != "no_feedback",
    })
    outcome = evaluate_episode(
        rows, variant, {"window_size": size, "audit_k": 2, "m1": 20, "m2": 20},
        design["models"]["baf-mlp"], design, {"errors": 4, "rows": 100},
    )
    assert outcome["decision"] == "HOLD"
    assert not outcome["harm_confirmed"]
    assert all(outcome["used"][key] <= outcome["quota"][key] for key in outcome["used"])
    verified = outcome["windows"][1]["verification"]
    assert verified["opened"]["rows"] == {"stable": 33, "delayed_tight": 29, "no_feedback": 0}[variant]


def passing_grid(model, design):
    policy = design["models"][model]
    cases = [
        {"seed": seed, "variant": variant, "full_windows": 3, "windows": [
            {"verification": {"opened": {"rows": 1}}},
        ], "quota": {"verify": 100, "train": 50, "gate": 50, "total": 200},
         "used": {"verify": 1, "train": 0, "gate": 0, "total": 1},
         "decision": "READY_FOR_RETRAIN" if variant == "hidden_harm" else "HOLD"}
        for seed in design["pilot_seeds"] for variant in VARIANTS
    ]
    return [
        {"window_size": size, "audit_k": audit, "m1": m1, "m2": m2, "runs": copy.deepcopy(cases)}
        for size in policy["window_sizes"] for audit in design["audit_windows"]
        for m1, m2 in policy["verify_batches"]
    ]


def test_selects_smallest_quota_then_window_audit_and_batch(design):
    candidates = passing_grid("baf-mlp", design)
    expected = select_candidate(list(reversed(candidates)), design)
    assert expected["window_size"] == 4096 and expected["audit_k"] == 2
    assert (expected["m1"], expected["m2"]) == (512, 512)
    candidates[1]["runs"][0]["quota"]["total"] -= 1  # A stable case does not change nominal quota.
    assert select_candidate(candidates, design) == expected
    candidates[1]["runs"][2]["quota"]["total"] -= 1
    assert select_candidate(candidates, design)["m2"] == 1024


def test_gate_fixture_proves_pass_fail_and_hold(design):
    outcomes = gate_fixture_outcomes(design["gate"], design["models"]["baf-mlp"]["gate"])
    assert outcomes == {
        "paired_improvement": "PASS", "too_few_labels": "HOLD", "too_few_positives": "HOLD",
        "primary_margin": "FAIL", "historical_primary": "FAIL", "historical_recall": "FAIL",
        "historical_brier": "FAIL",
    }


def test_lock_requires_complete_passing_grid_and_preserves_immutable_reports(tmp_path, design):
    reports = []
    for model in design["models"]:
        path = tmp_path / f"{model}.json"
        candidates = passing_grid(model, design)
        report = {
            "model": model, "version": 1, "design_sha256": json_digest(design),
            "candidates": candidates, "selected": select_candidate(candidates, design),
            "snapshot_id": "snapshot", "pilot_manifest_sha256": "pilot", "split": {}, "champion": {},
            "gate_fixtures": gate_fixture_outcomes(design["gate"], design["models"][model]["gate"]),
        }
        write_json(path, report)
        reports.append(path)
    result = pilot.lock(reports, design)
    assert result == pilot.lock(reports[::-1], design)
    assert result["lock_sha256"] == json_digest({k: v for k, v in result.items() if k != "lock_sha256"})
    with pytest.raises(ValueError, match="both models"):
        pilot.lock(reports[:1], design)
    report = json.loads(reports[-1].read_bytes())
    report["candidates"].pop()
    with pytest.raises(ValueError, match="Refusing to replace"):
        write_json(reports[-1], report)
    reports[-1].write_bytes(canonical_json(report))
    with pytest.raises(ValueError, match="complete registered grid"):
        pilot.lock(reports, design)

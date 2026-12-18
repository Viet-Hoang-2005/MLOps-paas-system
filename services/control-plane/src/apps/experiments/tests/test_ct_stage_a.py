from types import SimpleNamespace

import pytest

from apps.ct import publication
from apps.experiments import matrix


@pytest.mark.parametrize(
    ("mode", "manual", "stop"),
    [("automatic", False, False), ("manual_approval", True, False), ("stop_at_candidate", False, True)],
)
def test_live_recipe_and_cutover_modes_are_independent(mode, manual, stop):
    config = {"origin": "self_service", "mode": "live", "execution_mode": "live_automation", "cutover_mode": mode}
    run = SimpleNamespace(decision=SimpleNamespace(policy=SimpleNamespace(config=config)))

    assert publication.self_service(run)
    assert publication.manual(run) is manual
    assert publication.stops_at_candidate(run) is stop


def test_matrix_summarizes_gate_results_without_requiring_a_gate(monkeypatch):
    session = SimpleNamespace(
        public_id="session", state="completed", seed=1, total_windows=0,
        scenario_input=SimpleNamespace(manifest={"document": {}}),
    )
    monkeypatch.setattr(matrix.replay_report, "render", lambda _: {
        "report": {
            "windows": [], "pins": {}, "score_source": "live_version", "ledger": {},
            "cost": {"wall_seconds": 0, "predict_calls": 0, "training_jobs": 0, "vcpu_seconds": 0},
            "recovery": {"status": "not_applicable"},
        },
        "details": {
            "windows": [], "label_units_used": 0,
            "candidates": [{"gate": {"status": status}} for status in ("pass", "fail", "hold", "error")] + [{"gate": None}],
        },
    })
    result = matrix.summarize_session(session)
    assert result["candidates_passed"] == 1
    assert result["candidates_rejected"] == 1
    assert result["candidates_gate_held"] == 1
    assert result["candidates_gate_errors"] == 1
    assert result["candidates_not_evaluated"] == 1


@pytest.mark.parametrize("mismatch", ["conditions", "duplicate", "partial"])
def test_matrix_excludes_invalid_seed_pairs(mismatch):
    def entry(policy_id, error):
        return {
            "policy_revision_id": policy_id, "policy_title": policy_id, "scenario_key": "scenario",
            "scenario_title": "Scenario", "seed": 1,
            "summary": {
                "session_id": policy_id, "state": "completed",
                "pins": {"version_id": "version", "dataset_digest": "dataset"},
                "score_source": "live_version", "total_windows": 2, "window_count": 2,
                "comparison_conditions": {"label_clock": 0}, "mean_observed_error": error,
            },
        }

    baseline, candidate = entry("baseline", 0.25), entry("candidate", 0.2)
    assert matrix.compare_summaries([baseline, candidate])["paired"][0]["n_pairs"] == 1
    entries = [baseline, candidate]
    if mismatch == "conditions":
        candidate["summary"]["comparison_conditions"] = {"label_clock": 1}
    elif mismatch == "duplicate":
        entries.append(entry("candidate", 0.15))
    else:
        candidate["summary"]["window_count"] = 1
    assert matrix.compare_summaries(entries)["paired"] == []

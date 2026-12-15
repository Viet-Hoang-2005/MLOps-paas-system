import pytest

from replay.rq1.recovery import measure


def windows(*values):
    return [
        dict(
            ordinal=i,
            version=version,
            full=full,
            increase=value,
            start=(i - 1) * 10,
            end=i * 10,
        )
        for i, (version, value, full) in enumerate(values, 1)
    ]


BAD = ("A", 0.07, True)
GOOD = ("A", 0.02, True)
NEW = ("B", 0.02, True)


@pytest.mark.parametrize(
    ("tail", "status", "delay"),
    [
        ([GOOD, GOOD], "self_recovered", 2),
        ([GOOD, NEW, NEW], "recovered_after_update", 3),
        ([BAD, BAD], "not_recovered", None),
        ([GOOD, ("A", 0, False)], "censored", None),
        ([GOOD, (None, None, True), GOOD], "insufficient_data", None),
    ],
)
def test_locked_recovery(tail, status, delay):
    data = measure(windows(BAD, *tail), "A", 0.06, 0.02, 1)
    assert data["degraded"] == 1 and data["recovered"] == int(delay is not None)
    assert data["censored_at_end"] == int(status == "censored")
    [segment] = data["segments"]
    assert segment["status"] == status
    assert segment["windows"] == delay
    assert segment["wall_seconds"] is None
    assert segment["replay_seconds"] == (10 * (1 + delay) if delay else None)


def test_next_onset_closes_interval_and_wall_is_independent():
    rows = windows(("A", 0.06, True), BAD, GOOD, BAD, NEW, NEW)
    rows[3]["started_at"] = "2026-12-15T01:00:00Z"
    rows[-1]["ended_at"] = "2026-12-15T01:00:12Z"
    data = measure(rows, "A", 0.06, 0.02, 1)
    assert data["censored_at_end"] == 0
    first, last = data["segments"]
    assert first["onset"] == 2 and first["status"] == "censored"
    assert last["onset"] == 4 and last["recovery"] == 6
    assert last["wall_seconds"] == 12 and last["replay_seconds"] == 30


def test_future_evaluator_uses_new_version_and_rejects_pre_promotion():
    from types import SimpleNamespace

    import pandas as pd

    from replay.rq1.post_update import score

    rows = [dict(start=i, end=i + 2, ordinal=i // 2 + 1) for i in range(0, 8, 2)]
    evaluator = SimpleNamespace(
        manifest={
            "policy": {
                "champion": {"model_sha256": "A"},
                "gate": {"metric": "balanced_accuracy"},
            },
            "windows": rows,
            "sha256": "simulated",
        },
        frame=pd.DataFrame({"sample_id": list("abcdefgh"), "probability": [1, 0] * 4}),
        labels=pd.DataFrame({"label": [0, 1] * 4}),
    )
    update = dict(
        manifest_sha256="simulated",
        promote_tick=2,
        version="B",
        threshold=0.5,
        predictions={
            key: dict(version="B", probability=i % 2) for i, key in enumerate("cdefgh")
        },
    )
    assert [w["error"] for w in score(evaluator, update)] == [0, 0, 0]
    del update["predictions"]["d"]
    update["predictions"]["f"]["version"] = "A"
    assert [w["error"] for w in score(evaluator, update)] == [None, None, 0]
    update["predictions"]["a"] = {"version": "B", "probability": 0}
    with pytest.raises(ValueError, match="pre-promotion"):
        score(evaluator, update)


def test_simulated_future_predictions_cross_only_evaluator_boundary(tmp_path):
    import json
    import subprocess
    import sys

    from replay.pilot_data import read_csv
    from replay.rq1.prepare import prepare

    public, restricted = tmp_path / "public", tmp_path / "restricted"
    _, index = prepare(
        "diabetes-logreg", "fixture", public, restricted, scenarios=["S0"], seeds=[1701]
    )
    [entry] = index["episodes"]
    episode = entry["episode"]
    frame = read_csv(public / episode / "samples.csv").iloc[64:]
    update = {
        "manifest_sha256": entry["manifest_sha256"],
        "promote_tick": 64,
        "version": "simulated-new",
        "threshold": 0.5,
        "predictions": {
            r.sample_id: {
                "version": "simulated-new",
                "probability": 1 - float(r.probability),
            }
            for r in frame.itertuples()
        },
    }
    output = subprocess.run(
        [
            sys.executable,
            "-m",
            "replay.rq1.post_update",
            public / episode,
            restricted / episode,
            "B4",
        ],
        input=json.dumps(update),
        capture_output=True,
        text=True,
        check=True,
    )
    assert json.loads(output.stdout) == [
        {"ordinal": i, "error": 1} for i in range(2, 7)
    ]

from datetime import datetime, timedelta, timezone

import pytest

from replay.demo.protocol import load, recovery, statistics, validate


@pytest.mark.parametrize(
    "case", ["lock", "design", "seed", "group", "timeout", "budget"]
)
def test_protocol_rejects_changes(case):
    p, d, l = load()
    if case == "lock":
        p["pilot_lock_sha256"] = "0" * 64
    if case == "design":
        d["version"] = 3
    if case == "seed":
        p["benchmark_seeds"] = [1701]
    if case == "group":
        p["rq2"]["groups"][4]["repeats"] = 20
    if case == "timeout":
        p["rq2"]["groups"][0]["observe_seconds"] = -1
    if case == "budget":
        p["operations"]["aws_budget_usd"] = 0
    with pytest.raises(ValueError):
        validate(p, d, l)


def window(i, version="A", increase=0.005, full=True):
    return {"ordinal": i, "version": version, "increase": increase, "full": full}


def test_recovery():
    assert recovery(None, "A", 0.005) == ("not_measured", None)
    assert recovery([window(1), window(2)], "A", 0.005) == ("self_recovered", 2)
    assert recovery([window(1), window(2, "B"), window(3, "B")], "A", 0.005) == (
        "recovered_after_update",
        3,
    )
    assert recovery([window(1), window(2, full=False)], "A", 0.005) == (
        "censored",
        None,
    )
    for w in (window(2, increase=None), window(2, None)):
        assert recovery([window(1), w, window(3)], "A", 0.005) == (
            "insufficient_data",
            None,
        )
    assert recovery([window(1), window(2, increase=0.006), window(3)], "A", 0.005) == (
        "not_recovered",
        None,
    )


@pytest.mark.parametrize("n,p95", [(5, 5), (20, 19)])
def test_stats(n, p95):
    t = datetime(2026, 1, 1, tzinfo=timezone.utc)
    attempts = [
        {
            "outcome": "recovered",
            "injected_at": t.isoformat(),
            "detected_at": t.isoformat(),
            "restored_at": t.isoformat(),
            "recovered_at": (t + timedelta(seconds=i)).isoformat(),
        }
        for i in range(1, n + 1)
    ]
    attempts.extend(
        [
            {"outcome": "timeout"},
            {"outcome": "recovered"},
            dict(attempts[0], warmup=True),
        ]
    )
    assert statistics(attempts) == {
        "valid": n,
        "attempts": n + 2,
        "timeouts": 1,
        "median": (n + 1) / 2,
        "p95": p95,
    }
    attempts[0]["recovered_at"] = (t - timedelta(seconds=1)).isoformat()
    with pytest.raises(ValueError):
        statistics(attempts)

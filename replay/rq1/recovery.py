"""Quality recovery intervals, independent of the Evaluator's runtime."""

from datetime import datetime, timezone

from replay.demo.protocol import recovery, require


def wall_time(value):
    result = datetime.fromisoformat(value)
    require(result.tzinfo == timezone.utc, "Expected UTC window time.")
    return result


def measure(windows, champion, delta_harm, delta_keep, seconds_per_sample):
    onsets = []
    previous = False
    for index, row in enumerate(windows):
        harmful = row["increase"] is not None and row["increase"] > delta_harm
        if harmful and not previous:
            onsets.append(index)
        previous = harmful

    segments = []
    for index, stop in zip(onsets, [*onsets[1:], len(windows)]):
        first = windows[index]
        status, end = recovery(windows[index + 1 : stop], champion, delta_keep)
        wall = replay = None
        if end is not None:
            last = windows[end - 1]
            replay = (last["end"] - first["start"]) * seconds_per_sample
            if first.get("started_at") and last.get("ended_at"):
                wall = (
                    wall_time(last["ended_at"]) - wall_time(first["started_at"])
                ).total_seconds()
                require(wall >= 0, "Non-monotone wall clock.")
        segments.append(
            {
                "status": status,
                "onset": first["ordinal"],
                "recovery": end,
                "windows": end - first["ordinal"] if end is not None else None,
                "replay_seconds": replay,
                "wall_seconds": wall,
            }
        )
    return {
        "degraded": len(segments),
        "recovered": sum(s["recovery"] is not None for s in segments),
        "censored_at_end": int(bool(segments) and segments[-1]["status"] == "censored"),
        "segments": segments,
    }


def summarize_candidate(result, evidence, lock, design):
    """Derive every published count, step and delta from the sealed measurements."""
    from replay.ct_core import verdict

    policy = lock["models"][result["model"]]
    champion = policy["champion"]["model_sha256"]
    [ready] = [d for d in result["decisions"] if d["action"] == "READY_FOR_RETRAIN"]
    [trigger] = [
        d
        for d in result["decisions"]
        if d["action"] == "TRIGGER" and d["window"] == ready["window"]
    ]
    source = evidence["source"]
    require(source in {"offline_candidate", "executed"}, "Unmeasured candidate.")
    require(
        result["scope"] in {"pilot", "benchmark"}
        and result["policy"] in {"B1", "B2", "B3", "B4", "B5"}
        and result["scenario"] in {"S2", "S3", "S5"}
        and (
            result["ablation"] is None
            or (
                result["policy"] == "B4"
                and result["model"] == "baf-mlp"
                and result["ablation"] in design["ablations"]
            )
        )
        and all(
            evidence[k] == result[k]
            for k in ("episode", "policy", "ablation", "manifest_sha256")
        )
        and isinstance(evidence["version"], str)
        and 0 < len(evidence["version"]) <= 128
        and evidence["version"] != champion
        and type(evidence["threshold"]) in (float, int)
        and 0 <= evidence["threshold"] <= 1,
        "Invalid Candidate identity.",
    )
    wall_time(evidence["measured_at"])
    keys = set(
        "source gate train_tick verdict_tick promote_tick wall_times version threshold episode policy ablation manifest_sha256 reference_error future measured_at".split()
    )
    if source == "executed":
        keys.add("ct_run_id")
        require(evidence["ct_run_id"] == result["ct_run_id"], "Missing CT link.")
    require(set(evidence) - {"summary"} == keys, "Unknown Candidate fields.")
    gate = evidence["gate"]
    require(
        set(gate) == {"status", "gate", "historical_holdout"}
        and gate["status"] == "scored",
        "Expected a scored Gate.",
    )
    for name in ("gate", "historical_holdout"):
        require(
            set(gate[name]) == {"champion", "candidate"}
            and all(
                set(metrics) == {"primary", "recall", "fnr", "brier"}
                and all(type(v) in (float, int) for v in metrics.values())
                for metrics in gate[name].values()
            ),
            "Invalid Gate fields.",
        )
    for pool, key in (("train", "retrain"), ("gate", "gate")):
        support = ready["support"][pool]
        require(
            support["rows"] >= policy[key]["rows"]
            and policy[key]["positives"] <= support["positives"] < support["rows"],
            "Insufficient approved feedback.",
        )
    outcome, reason = verdict(gate, lock["gate"])
    promotion = evidence["promote_tick"]
    train, decision = evidence["train_tick"], evidence["verdict_tick"]
    end = result["evidence"][-1]["end"]
    require(
        type(train) is int
        and type(decision) is int
        and ready["tick"] <= train <= decision <= end
        and (
            promotion is None
            or (
                type(promotion) is int
                and outcome == "pass"
                and decision <= promotion <= end
            )
        )
        and (
            source != "offline_candidate"
            or (
                train == decision == ready["tick"]
                and (outcome == "pass") == (promotion == decision)
            )
        ),
        "Invalid Candidate timeline.",
    )
    require(isinstance(evidence["future"], list), "Invalid future windows.")
    post = iter(evidence["future"])
    windows = []
    reference = evidence["reference_error"]
    require(
        type(reference) in (float, int) and 0 <= reference <= 1, "Invalid reference."
    )
    times = evidence["wall_times"]
    require(
        isinstance(times, list)
        and (
            not times
            or (source == "executed" and len(times) == len(result["evidence"]))
        ),
        "Invalid wall clock.",
    )
    previous_end = None
    for index, (window, truth) in enumerate(
        zip(result["evidence"], result["evaluation"]["windows"], strict=True)
    ):
        require(
            type(window["full"]) is bool
            and window["full"]
            == (window["end"] - window["start"] == policy["window_size"]),
            "Unexpected window size.",
        )
        version, error = champion, truth["error"]
        if promotion is not None and window["end"] > promotion:
            new = next(post, None)
            require(
                new is not None
                and set(new) == {"ordinal", "error"}
                and new["ordinal"] == window["ordinal"],
                "Missing future window.",
            )
            error = new["error"]
            require(
                error is None
                or (
                    window["start"] >= promotion
                    and type(error) in (float, int)
                    and 0 <= error <= 1
                ),
                "Invalid post-update error.",
            )
            version = evidence["version"] if error is not None else None
        else:
            require(
                (error - reference > policy["delta_harm"]) == truth["harm"],
                "Onset differs from Replay.",
            )
        point = {k: window[k] for k in ("ordinal", "full", "start", "end")}
        point.update(
            version=version, increase=error - reference if error is not None else None
        )
        if times:
            clock = times[index]
            require(set(clock) == {"started_at", "ended_at"}, "Invalid clock fields.")
            start, finish = wall_time(clock["started_at"]), wall_time(clock["ended_at"])
            require(
                start <= finish and (previous_end is None or previous_end <= start),
                "Non-monotone wall clock.",
            )
            previous_end = finish
            point.update(clock)
        windows.append(point)
    require(next(post, None) is None, "Extra future window.")

    def ordinal(tick):
        return next(w["ordinal"] for w in windows if w["end"] >= tick)

    steps = {
        "trigger": trigger["window"],
        "train": ordinal(train),
        "verdict": ordinal(decision),
        "promote": ordinal(promotion) if promotion is not None else None,
    }
    delta = None
    if outcome in {"pass", "fail"}:
        delta = (
            gate["gate"]["candidate"]["primary"] - gate["gate"]["champion"]["primary"]
        )
    return {
        "steps": steps,
        "metric": policy["gate"]["metric"],
        "delta": delta,
        "verdict": outcome,
        "reason": reason,
        "recovery": measure(
            windows,
            champion,
            policy["delta_harm"],
            policy["delta_keep"],
            design["seconds_per_sample"],
        ),
    }

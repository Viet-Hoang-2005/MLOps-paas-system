import pandas as pd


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

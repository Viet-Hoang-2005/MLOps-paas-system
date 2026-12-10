import json
import subprocess
import sys

import pytest

from replay.ct_core import atc_error, cbpe_error, decide_b4, pool_and_rank, verify_error
from replay.pilot_data import json_digest, read_csv
from replay.rq1.contracts import POLICIES, design_and_lock, read_manifest
from replay.rq1.engine import Replay
from replay.rq1.evaluator import Evaluator
from replay.rq1.prepare import prepare
from replay.rq1.report import cell, paired


class DirectClient:
    """Run the production Evaluator dispatcher without process startup per test cell."""

    def __init__(self, evaluator):
        self.evaluator = evaluator

    def send(self, action, **fields):
        return self.evaluator.dispatch({"action": action, **fields})


@pytest.fixture(scope="module", params=["baf-mlp", "diabetes-logreg"])
def matrix(request, tmp_path_factory):
    root = tmp_path_factory.mktemp("rq1")
    public, restricted = root / "public", root / "restricted"
    index_path, index = prepare(request.param, "fixture", public, restricted)
    return public, restricted, index_path, index


def play(public, restricted, episode, policy, ablation=None, gate="PASS"):
    evaluator = Evaluator(public / episode, restricted / episode, policy, ablation)
    return Replay(
        public / episode, policy, ablation, DirectClient(evaluator), gate
    ).run()


def test_complete_matrix_and_ledger_invariants(matrix):
    public, restricted, _, index = matrix
    design, _ = design_and_lock()
    options = [(policy, None) for policy in POLICIES]
    if index["model"] == "baf-mlp":
        options += [("B4", ablation) for ablation in design["ablations"]]
    seen = set()
    count = 0
    for entry in index["episodes"]:
        assert entry["status"] == "READY"
        episode = entry["episode"]
        seen.add((episode.split("/")[2], int(episode.split("/")[1])))
        manifest = read_manifest(public / episode)
        for policy, ablation in options:
            result = play(public, restricted, episode, policy, ablation)
            count += 1
            assert result["manifest_sha256"] == entry["manifest_sha256"]
            held, used = (
                {pool: 0 for pool in manifest["pool_percent"]} for _ in range(2)
            )
            for event in result["ledger"]:
                pool, amount = event["pool"], event["amount"]
                held[pool] += amount if event["operation"] == "reserve" else -amount
                used[pool] += amount if event["operation"] == "commit" else 0
                assert 0 <= held[pool] <= result["budget"]["quota"][pool] - used[pool]
                assert "label" not in event
            assert held == result["budget"]["held"] == dict.fromkeys(held, 0)
            assert used == result["budget"]["used"]
            requested = set()
            for specification in result["requests"].values():
                assert requested.isdisjoint(specification["samples"])
                for sample_id in specification["samples"]:
                    assert (
                        pool_and_rank(
                            manifest["seed"], sample_id, manifest["pool_percent"]
                        )[0]
                        == specification["pool"]
                    )
                requested.update(specification["samples"])
            if policy in {"B0", "B5"}:
                assert used["verify"] == 0
            if episode.endswith("/no-feedback") and policy == "B4" and ablation is None:
                assert used == dict.fromkeys(used, 0)
                assert any(row["action"] == "HOLD" for row in result["decisions"])
                assert result["metrics"]["train"] == 0
    assert seen == {
        (f"S{scenario}", seed) for scenario in range(6) for seed in range(1701, 1704)
    }
    expected = 462 if index["model"] == "baf-mlp" else 168
    assert count == expected


def test_hidden_harm_needs_audit_and_output_is_deterministic(matrix):
    public, restricted, _, index = matrix
    episode = f"{index['model']}/1701/S3/age"
    result = play(public, restricted, episode, "B4")
    assert result["metrics"]["detected_segments"] == 1
    assert any(
        row["action"] == "REQUEST_LABELS" and row["window"] == 3
        for row in result["decisions"]
    )
    assert json_digest(result) == json_digest(play(public, restricted, episode, "B4"))
    if index["model"] == "baf-mlp":
        no_audit = play(public, restricted, episode, "B4", "no-audit")
        assert no_audit["metrics"]["triggers"] == 0
        assert paired([cell(result), cell(no_audit)])


@pytest.mark.parametrize("gate", ["PASS", "FAIL", "HOLD"])
def test_fixture_train_gate_and_promote(matrix, gate):
    public, restricted, _, index = matrix
    variant = "variant-III" if index["model"] == "baf-mlp" else "specialty"
    episode = f"{index['model']}/1701/S2/{variant}"
    result = play(public, restricted, episode, "B1", gate=gate)
    assert result["metrics"]["train"] > 0
    assert bool(result["metrics"]["promote"]) == (gate == "PASS")
    assert bool(result["metrics"]["gate_failed"]) == (gate == "FAIL")
    assert all(
        row["simulated"]
        for row in result["decisions"]
        if row["action"] in {"TRAIN", "GATE", "PROMOTE"}
    )


def test_evaluator_rejects_future_and_cross_pool_requests(matrix):
    public, restricted, _, index = matrix
    episode = f"{index['model']}/1701/S0/base"
    evaluator = Evaluator(public / episode, restricted / episode, "B4", None)
    client = DirectClient(evaluator)
    state = client.send(
        "start", manifest=evaluator.manifest["sha256"], policy="B4", ablation=None
    )
    keys = evaluator.frame["sample_id"].iloc[:64]
    verify = [key for key in keys if evaluator.membership[key][0] == "verify"]
    gate = next(key for key in keys if evaluator.membership[key][0] == "gate")
    size = evaluator.manifest["policy"]["window_size"]
    with pytest.raises(ValueError, match="outside sealed evidence"):
        client.send(
            "reserve",
            request="first",
            pool="verify",
            samples=verify[:1],
            deadline=size + 1,
        )
    with pytest.raises(ValueError, match="only once"):
        client.send("report")
    client.send("advance", tick=size)
    assert client.send("seal", ordinal=1) == {}
    with pytest.raises(ValueError, match="requested pool"):
        client.send(
            "reserve", request="first", pool="verify", samples=[gate], deadline=size + 1
        )
    request = {
        "request": "first",
        "pool": "verify",
        "samples": verify[:1],
        "deadline": size + 1,
    }
    reserved = client.send("reserve", **request)
    assert reserved == client.send("reserve", **request)
    with pytest.raises(ValueError, match="Idempotency conflict"):
        client.send("reserve", **{**request, "deadline": size + 2})
    response = client.send("advance", tick=size + 1)
    assert response["held"]["verify"] == 0
    assert response["quota"] == state["quota"]
    assert not client.send("advance", tick=size + 1)["events"]
    with pytest.raises(ValueError, match="only be reserved once"):
        client.send("reserve", **{**request, "request": "second"})
    client.send("advance", tick=size * 2)
    client.send("seal", ordinal=2)
    train = [
        key
        for key in evaluator.frame["sample_id"].iloc[: size * 2]
        if evaluator.membership[key][0] == "train"
    ]
    assert len(train) > state["quota"]["train"]
    with pytest.raises(ValueError, match="budget exceeded"):
        client.send(
            "reserve",
            request="train",
            pool="train",
            samples=train,
            deadline=size * 2 + 1,
        )


def test_oracle_seal_returns_only_trigger_and_reference_algorithms_match(matrix):
    public, restricted, _, index = matrix
    episode = f"{index['model']}/1701/S3/age"
    evaluator = Evaluator(public / episode, restricted / episode, "B5", None)
    client = DirectClient(evaluator)
    manifest = evaluator.manifest
    client.send("start", manifest=manifest["sha256"], policy="B5", ablation=None)
    client.send("advance", tick=manifest["windows"][0]["end"])
    assert list(client.send("seal", ordinal=1)) == ["trigger"]
    run = play(public, restricted, episode, "B5")
    window = run["evidence"][0]
    probabilities = (
        evaluator.frame["probability"].iloc[: window["end"]].astype(float).tolist()
    )
    assert window["cbpe"] == cbpe_error(probabilities, manifest["threshold"])
    assert window["atc"] == atc_error(
        probabilities, manifest["reference"]["atc_threshold"]
    )


def test_two_round_verification_guard_and_strict_threshold():
    policy = {
        "min_positive_labels": 3,
        "tau_disagree": 0.02,
        "delta_keep": 0.005,
        "delta_harm": 0.02,
    }
    reference = {"rows": 1000, "errors": 0}
    missing = verify_error(0, 500, 0, reference, 0.0, policy)
    assert missing["reason"] == "insufficient_classes"
    assert (
        decide_b4(
            due=True,
            round_number=1,
            evidence=missing,
            new_labels=True,
            can_request=True,
            policy=policy,
        )[0]
        == "REQUEST_LABELS"
    )
    assert decide_b4(
        due=True,
        round_number=2,
        evidence=missing,
        new_labels=False,
        can_request=False,
        policy=policy,
    ) == ("HOLD", "second_round_no_feedback")
    harm = verify_error(100, 500, 10, reference, 0.0, policy)
    assert harm["decision"] == "HARM" and harm["disagreement"] > policy["tau_disagree"]
    assert (
        decide_b4(
            due=True,
            round_number=1,
            evidence=harm,
            new_labels=True,
            can_request=True,
            policy=policy,
        )[0]
        == "REQUEST_LABELS"
    )
    assert (
        decide_b4(
            due=True,
            round_number=2,
            evidence=harm,
            new_labels=True,
            can_request=False,
            policy=policy,
        )[0]
        == "HARM"
    )


def test_cli_public_bundle_and_reports_have_no_raw_labels(matrix, tmp_path):
    public, restricted, index_path, index = matrix
    episode = f"{index['model']}/1701/S3/age"
    assert "label" not in read_csv(public / episode / "samples.csv")
    output = tmp_path / "output"
    command = [
        sys.executable,
        "-m",
        "replay.rq1",
        "run",
        str(index_path),
        str(output),
        "--restricted",
        str(restricted),
        "--episode",
        episode,
        "--policy",
        "B4",
    ]
    subprocess.run(command, check=True)
    run_index = json.loads((output / "run-index.json").read_bytes())
    result = json.loads((output / run_index["cells"][0]["result"]).read_bytes())
    assert all("label" not in row for row in result["ledger"])
    subprocess.run(
        [
            sys.executable,
            "-m",
            "replay.rq1",
            "summarize",
            str(tmp_path / "report"),
            str(output / "run-index.json"),
        ],
        check=True,
    )
    assert (tmp_path / "report" / "cells.csv").is_file()

"""Drive one RQ1 cell on a simulated clock using only public evidence and authorized feedback."""

import json
import math
import socket
import subprocess
from dataclasses import dataclass, field
from time import perf_counter

from replay.ct_core import atc_error, cbpe_error, decide_b4, verify_error
from replay.pilot_data import check_ids, json_digest, read_csv
from replay.pilot_simulation import gate_contract
from replay.rq1.contracts import (
    POLICIES,
    design_and_lock,
    entries,
    read_manifest,
    timestamp,
)
from replay.rq1.drift import run_drift

POLICY_VERSION = "rq1-policy-v1"


class EvaluatorClient:
    def __init__(self, incoming, outgoing):
        self.incoming = incoming
        self.outgoing = outgoing

    def send(self, action, **fields):
        line = json.dumps({"action": action, **fields}, allow_nan=False)
        self.outgoing.write(line + "\n")
        self.outgoing.flush()
        raw = self.incoming.readline()
        if not raw:
            raise RuntimeError("Evaluator closed the connection before responding.")
        response = json.loads(raw)
        if "error" in response:
            raise ValueError(f"Evaluator rejected {action}: {response['error']}")
        return response["result"]


@dataclass
class Verification:
    evidence: dict
    round: int = 1
    deadline: int = 0
    requested: list = field(default_factory=list)


@dataclass
class Collection:
    ordinal: int
    deadline: int
    attempt: int
    requests: dict = field(default_factory=lambda: {"train": [], "gate": []})


class Replay:
    def __init__(
        self, directory, policy, ablation, client, fixture_gate="PASS", drift_cache=None
    ):
        self.manifest = read_manifest(directory)
        self.policy = self.manifest["policy"]
        self.policy_name = policy
        self.ablation = ablation
        self.fixture_gate = fixture_gate
        self.client = client
        self.samples = read_csv(directory / "samples.csv")
        self.reference = read_csv(directory / "reference.csv")
        self.ids = self.samples["sample_id"].tolist()
        self.membership = entries(
            self.ids, self.manifest["seed"], self.manifest["pool_percent"]
        )
        self.probabilities = self.samples["probability"].astype(float).tolist()
        self.predicted = dict(
            zip(
                self.ids,
                [p >= self.manifest["threshold"] for p in self.probabilities],
                strict=True,
            )
        )
        self.windows = self.manifest["windows"]
        self.drift_cache = {} if drift_cache is None else drift_cache
        self.validate()
        self.clock = 0
        self.sealed = 0
        self.cursor = 0
        self.final_tick = len(self.samples)
        self.requested = set()
        self.requests = {}
        self.feedback = {}
        self.verification = {}
        self.collection = None
        self.attempts = 0
        self.pending_trigger = None
        self.state = None
        self.log = []
        self.ledger = []
        self.evidence = []
        self.champion = self.policy["champion"]["model_sha256"]

    def validate(self):
        check_ids(self.samples)
        design, lock = design_and_lock()
        manifest = self.manifest
        common = {
            "design_sha256": json_digest(design),
            "pilot_lock_sha256": design["pilot_lock_sha256"],
            "pool_percent": lock["pool_percent"],
            "drift": {
                name: design[name]
                for name in (
                    "drift_threshold",
                    "drift_min_samples",
                    "evidently_version",
                )
            },
            "gate": lock["gate"],
        }
        if any(manifest[key] != value for key, value in common.items()):
            raise ValueError("RQ1 episode differs from the locked study design.")
        scope = manifest["scope"]
        if (
            scope not in {"fixture", "pilot", "benchmark"}
            or manifest["seed"]
            not in lock["benchmark_seeds" if scope == "benchmark" else "pilot_seeds"]
        ):
            raise ValueError("Unexpected RQ1 episode scope or seed.")
        if scope != "fixture" and (
            self.policy != lock["models"][manifest["model"]]
            or manifest["threshold"] != self.policy["champion"]["decision_threshold"]
        ):
            raise ValueError("RQ1 Champion or policy differs from the Pilot lock.")
        if self.policy_name not in POLICIES or (
            self.ablation
            and (
                self.policy_name != "B4"
                or manifest["model"] != "baf-mlp"
                or self.ablation not in design["ablations"]
            )
        ):
            raise ValueError("Invalid RQ1 policy or ablation.")
        if scope != "fixture" and self.fixture_gate != "PASS":
            raise ValueError(
                "Gate outcomes can only be configured for fixture sessions."
            )
        columns = manifest["schema"]["feature_order"]
        if (
            list(self.samples) != ["sample_id", *columns, "probability", "observed_at"]
            or list(self.reference) != [*columns, "prediction"]
            or any(not math.isfinite(p) or not 0 <= p <= 1 for p in self.probabilities)
            or not 0 < len(self.ids)
        ):
            raise ValueError("Invalid RQ1 prediction contract.")
        previous = 0
        size = self.policy["window_size"]
        for ordinal, window in enumerate(self.windows, 1):
            start, end = window["start"], window["end"]
            if (
                start != previous
                or end != min(start + size, len(self.ids))
                or start >= end
                or window["ordinal"] != ordinal
                or window["full"] != (end - start == size)
                or window["membership_sha256"] != json_digest(self.ids[start:end])
                or window["starts_at"] != timestamp(manifest, start)
                or window["ends_at"] != timestamp(manifest, end)
            ):
                raise ValueError(
                    "RQ1 window boundaries or membership differ from the sealed manifest."
                )
            previous = end
        if previous != len(self.ids) or self.samples["observed_at"].tolist() != [
            timestamp(manifest, index) for index in range(len(self.ids))
        ]:
            raise ValueError("RQ1 prediction stream is not complete or ordered.")

    def decision(self, action, ordinal, reason, **extra):
        self.log.append(
            {
                "tick": self.clock,
                "at": timestamp(self.manifest, self.clock),
                "window": ordinal,
                "action": action,
                "reason": reason,
                "champion": self.champion,
                **extra,
            }
        )

    def eligible(self, pool, start, end, maximum):
        remaining = (
            self.state["quota"][pool]
            - self.state["held"][pool]
            - self.state["used"][pool]
        )
        keys = (
            key
            for key in self.ids[start:end]
            if self.membership[key][0] == pool and key not in self.requested
        )
        return sorted(keys, key=lambda key: (self.membership[key][1], key))[
            : min(remaining, maximum)
        ]

    def reserve(self, pool, keys, deadline, ordinal):
        request = f"r{len(self.requests) + 1}"
        response = self.client.send(
            "reserve", request=request, pool=pool, samples=keys, deadline=deadline
        )
        self.requests[request] = {
            "pool": pool,
            "samples": keys,
            "deadline": deadline,
            "window": ordinal,
        }
        self.feedback[request] = {}
        self.requested.update(keys)
        self.ledger.append(response.pop("entry"))
        self.state = response
        return request

    def advance(self, tick):
        self.clock = tick
        self.consume(self.client.send("advance", tick=tick))

    def consume(self, response):
        for event in response.pop("events"):
            if event["operation"] == "commit":
                self.feedback[event["request"]][event["sample_id"]] = event["label"]
            self.ledger.append(
                {key: value for key, value in event.items() if key != "label"}
            )
        self.state = response

    def diagnostic(self, verify):
        labels = self.labels_for(verify.requested)
        errors = sum(
            (label == 1) != self.predicted[key] for key, label in labels.items()
        )
        return verify_error(
            errors,
            len(labels),
            sum(labels.values()),
            self.manifest["reference"],
            verify.evidence["cbpe"],
            self.policy,
        )

    def labels_for(self, requests):
        return {
            key: label
            for request in requests
            for key, label in self.feedback[request].items()
        }

    def request_verification(self, verify, keys, round_number):
        window = verify.evidence
        window_size = self.policy["window_size"]
        offset = window_size // 2 if round_number == 1 else window_size
        verify.deadline = min(self.final_tick, window["end"] + offset)
        verify.round = round_number
        request = self.reserve("verify", keys, verify.deadline, window["ordinal"])
        verify.requested.append(request)
        self.decision(
            "REQUEST_LABELS",
            window["ordinal"],
            f"round_{round_number}",
            round=round_number,
            request=request,
        )

    def start_verification(self, evidence, due):
        ordinal = evidence["ordinal"]
        keys = (
            self.eligible(
                "verify", evidence["start"], evidence["end"], self.policy["m1"]
            )
            if due
            else []
        )
        if self.policy_name == "B3":
            if due and not keys:
                self.decision("HOLD", ordinal, "verify_budget_or_pool_exhausted")
            if not keys:
                return
        else:
            action, reason = decide_b4(
                due=due,
                round_number=0,
                evidence=None,
                new_labels=False,
                can_request=bool(keys),
                policy=self.policy,
            )
            if action != "REQUEST_LABELS":
                self.decision(action, ordinal, reason)
                return
        verify = self.verification[ordinal] = Verification(evidence)
        self.request_verification(verify, keys, 1)

    def finish_verification(self, ordinal, verify):
        labels = self.labels_for(verify.requested)
        extra = {
            "round": verify.round,
            "labels": len(labels),
            "positives": sum(labels.values()),
        }
        if self.policy_name == "B3":
            if (
                not self.policy["min_positive_labels"]
                <= extra["positives"]
                < len(labels)
            ):
                action, reason = "HOLD", "insufficient_classes"
            elif (
                self.true_error(labels) - self.reference_error
                > self.policy["delta_harm"]
            ):
                action, reason = "HARM", "sample_error"
            else:
                action, reason = "KEEP", "sample_error"
        else:
            diagnosis = self.diagnostic(verify)
            window = verify.evidence
            keys = self.eligible(
                "verify", window["start"], window["end"], self.policy["m2"]
            )
            action, reason = decide_b4(
                due=True,
                round_number=verify.round,
                evidence=diagnosis,
                new_labels=bool(self.feedback[verify.requested[-1]]),
                can_request=bool(keys)
                and self.ablation != "one-round"
                and self.clock < self.final_tick,
                policy=self.policy,
            )
            if action == "REQUEST_LABELS":
                self.request_verification(verify, keys, 2)
                return
            extra["verification"] = diagnosis
        del self.verification[ordinal]
        if action == "HARM":
            self.trigger(ordinal, reason, **extra)
        else:
            self.decision(action, ordinal, reason, **extra)

    def true_error(self, labels):
        return sum(
            (label == 1) != self.predicted[key] for key, label in labels.items()
        ) / len(labels)

    @property
    def reference_error(self):
        reference = self.manifest["reference"]
        return reference["errors"] / reference["rows"]

    def estimates(self, window):
        start, end = window["start"], window["end"]
        scores = self.probabilities[start:end]
        threshold = self.manifest["threshold"]
        cache_key = (self.manifest["sha256"], window["ordinal"])
        if cache_key not in self.drift_cache:
            if self.manifest["scope"] == "fixture":
                self.drift_cache[cache_key] = {
                    "status": "simulated",
                    "has_drift": self.manifest["scenario"] in {"S1", "S2", "S5"}
                    and window["ordinal"] in {2, 3},
                }
            else:
                current = self.samples.iloc[start:end].copy()
                mapping = self.manifest["class_mapping"]
                current["prediction"] = [
                    mapping["1" if p >= threshold else "0"] for p in scores
                ]
                try:
                    self.drift_cache[cache_key] = run_drift(
                        self.reference,
                        current,
                        self.manifest["schema"],
                        self.manifest["drift"],
                    )
                except (ValueError, RuntimeError) as exc:
                    self.drift_cache[cache_key] = {
                        "status": "failed",
                        "reason": type(exc).__name__,
                        "detail": str(exc),
                    }
        return {
            **window,
            "snapshot_sha256": json_digest(
                self.samples.iloc[start:end].to_dict("records")
            ),
            "champion": self.champion,
            "decision_threshold": threshold,
            "calibration_version": self.policy["champion"]["calibration_version"],
            "cbpe": cbpe_error(scores, threshold),
            "atc": atc_error(scores, self.manifest["reference"]["atc_threshold"]),
            "drift": self.drift_cache[cache_key],
        }

    def seal(self, window):
        oracle = self.client.send("seal", ordinal=window["ordinal"])
        self.sealed = window["end"]
        if self.champion.startswith("simulated-"):
            # A fixture promotion exercises state transitions. Continue scoring with
            # the recorded initial model because no Candidate predictions were produced.
            evidence = {
                **self.estimates(window),
                "scored_champion": self.policy["champion"]["model_sha256"],
            }
            self.evidence.append(evidence)
            self.decision("KEEP", window["ordinal"], "fixture_promotion_completed")
            return
        evidence = self.estimates(window)
        self.evidence.append(evidence)
        ordinal = window["ordinal"]
        audit = window["full"] and ordinal % self.policy["audit_k"] == 0
        drift = evidence["drift"].get("has_drift", False)
        cbpe = evidence["cbpe"] - self.reference_error > self.policy["delta_harm"]
        atc = evidence["atc"] - self.reference_error > self.policy["delta_harm"]
        if self.policy_name in {"B3", "B4"}:
            due = (
                audit
                if self.policy_name == "B3"
                else (audit and self.ablation != "no-audit") or drift or cbpe
            )
            self.start_verification(evidence, due)
            return
        signal = {
            "B0": False,
            "B1": drift,
            "B2": cbpe,
            "B2-ATC": atc,
            "B5": oracle.get("trigger", False),
        }[self.policy_name]
        if signal:
            self.trigger(
                ordinal,
                {"B1": "evidently", "B2": "cbpe", "B2-ATC": "atc", "B5": "oracle"}[
                    self.policy_name
                ],
            )
        else:
            if self.policy_name == "B1" and evidence["drift"]["status"] in {
                "failed",
                "skipped",
            }:
                self.decision("HOLD", ordinal, "drift_unavailable")
            else:
                self.decision(
                    "KEEP",
                    ordinal,
                    "baseline" if self.policy_name == "B0" else "no_trigger",
                )

    def trigger(self, ordinal, reason, **extra):
        self.decision("TRIGGER", ordinal, reason, **extra)
        if (
            not self.collection
            and self.pending_trigger is None
            and not self.champion.startswith("simulated-")
        ):
            self.pending_trigger = ordinal

    def collect(self):
        if self.pending_trigger is not None and self.collection is None:
            if self.clock == self.final_tick:
                self.decision("HOLD", self.pending_trigger, "episode_ended")
            else:
                self.attempts += 1
                self.collection = Collection(
                    self.pending_trigger,
                    min(self.final_tick, self.clock + self.policy["window_size"]),
                    self.attempts,
                )
                self.decision(
                    "COLLECT", self.pending_trigger, "triggered", attempt=self.attempts
                )
            self.pending_trigger = None
        if self.collection is not None:
            for pool, requests in self.collection.requests.items():
                keys = self.eligible(pool, 0, self.sealed, self.state["quota"][pool])
                if keys:
                    requests.append(
                        self.reserve(
                            pool,
                            keys,
                            self.collection.deadline,
                            self.collection.ordinal,
                        )
                    )

    def finish_collection(self):
        collection = self.collection
        self.collection = None
        support = {
            pool: {"rows": len(labels), "positives": sum(labels.values())}
            for pool, requests in collection.requests.items()
            for labels in [self.labels_for(requests)]
        }
        sufficient = all(
            support[pool]["rows"] >= self.policy[key]["rows"]
            and self.policy[key]["positives"]
            <= support[pool]["positives"]
            < support[pool]["rows"]
            for pool, key in (("train", "retrain"), ("gate", "gate"))
        )
        if not sufficient:
            self.decision(
                "HOLD",
                collection.ordinal,
                "insufficient_train_or_gate_labels",
                support=support,
            )
            return
        self.decision(
            "READY_FOR_RETRAIN",
            collection.ordinal,
            "label_requirements_met",
            support=support,
        )
        if self.manifest["scope"] != "fixture":
            return
        self.decision("TRAIN", collection.ordinal, "fixture_adapter", simulated=True)
        limits = self.manifest["gate"]
        gate_support = {
            **support["gate"],
            "required_rows": self.policy["gate"]["rows"],
            "required_positives": self.policy["gate"]["positives"],
        }
        deltas = {
            "primary": limits["minimum_primary_improvement"],
            "historical_primary": 0,
            "historical_recall": 0,
            "historical_brier": 0,
        }
        if self.fixture_gate == "FAIL":
            deltas["primary"] = 0
        elif self.fixture_gate == "HOLD":
            gate_support["required_rows"] = gate_support["rows"] + 1
        outcome = gate_contract(limits, gate_support, deltas)
        self.decision("GATE", collection.ordinal, outcome, simulated=True)
        if outcome == "PASS":
            previous = self.champion
            self.champion = f"simulated-{collection.attempt}"
            for ordinal in sorted(self.verification):
                self.decision("HOLD", ordinal, "superseded_fixture_evidence")
                for request in self.verification[ordinal].requested:
                    self.consume(self.client.send("cancel", request=request))
            self.verification.clear()
            self.decision(
                "PROMOTE",
                collection.ordinal,
                "fixture_adapter",
                simulated=True,
                previous_champion=previous,
            )

    def run(self):
        self.state = self.client.send(
            "start",
            manifest=self.manifest["sha256"],
            policy=self.policy_name,
            ablation=self.ablation,
        )
        while True:
            deadlines = [verify.deadline for verify in self.verification.values()]
            if self.collection:
                deadlines.append(self.collection.deadline)
            # Start by consuming already reserved feedback, including delivery at
            # the deadline, before evaluating any decision at this tick.
            next_window = (
                self.windows[self.cursor] if self.cursor < len(self.windows) else None
            )
            if next_window:
                deadlines.append(next_window["end"])
            if not deadlines:
                break
            self.advance(min(deadlines))
            # Resolve work anchored to earlier evidence before sealing a new window.
            for ordinal, verify in sorted(self.verification.items()):
                if verify.deadline == self.clock:
                    self.finish_verification(ordinal, verify)
            if next_window and self.clock == next_window["end"]:
                self.seal(next_window)
                self.cursor += 1
            self.collect()
            if self.collection and self.collection.deadline == self.clock:
                self.advance(self.clock)
                self.finish_collection()
        self.advance(self.final_tick)
        truth = self.client.send("report")
        return self.result(truth)

    def result(self, truth):
        from replay.rq1.report import detection

        opened = {}
        for pool in self.state["quota"]:
            labels = self.labels_for(
                [
                    request
                    for request, spec in self.requests.items()
                    if spec["pool"] == pool
                ]
            )
            opened[pool] = {"rows": len(labels), "positives": sum(labels.values())}
        return {
            "version": 1,
            "episode": self.manifest["episode"],
            "scope": self.manifest["scope"],
            "model": self.manifest["model"],
            "scenario": self.manifest["scenario"],
            "variant": self.manifest["variant"],
            "seed": self.manifest["seed"],
            "manifest_sha256": self.manifest["sha256"],
            "design_sha256": self.manifest["design_sha256"],
            "policy": self.policy_name,
            "policy_version": POLICY_VERSION,
            "snapshot_id": self.manifest["snapshot_id"],
            "ablation": self.ablation,
            "evaluation": truth,
            "labels_opened": opened,
            "budget": self.state,
            "metrics": detection(truth["windows"], self.evidence, self.log),
            "evidence": self.evidence,
            "decisions": self.log,
            "requests": self.requests,
            "ledger": self.ledger,
        }


def run_cell(
    directory,
    policy,
    ablation,
    command=None,
    fixture_gate="PASS",
    drift_cache=None,
    address=None,
):
    started = perf_counter()
    if address is not None:
        with socket.create_connection(address, timeout=10) as connection:
            connection.settimeout(600)
            with (
                connection.makefile("r", encoding="utf-8") as reader,
                connection.makefile("w", encoding="utf-8") as writer,
            ):
                result = Replay(
                    directory,
                    policy,
                    ablation,
                    EvaluatorClient(reader, writer),
                    fixture_gate,
                    drift_cache,
                ).run()
        return result, {"evaluation_wall_seconds": perf_counter() - started}
    with subprocess.Popen(
        command,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
        encoding="utf-8",
    ) as process:
        try:
            client = EvaluatorClient(process.stdout, process.stdin)
            result = Replay(
                directory, policy, ablation, client, fixture_gate, drift_cache
            ).run()
        finally:
            process.stdin.close()
        if process.wait(timeout=15):
            raise RuntimeError("Evaluator process failed.")
    return result, {"evaluation_wall_seconds": perf_counter() - started}

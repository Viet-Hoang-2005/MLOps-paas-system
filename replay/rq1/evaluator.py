"""Restricted Replay label broker and research metrics."""

import json

from replay.pilot_data import check_ids, json_digest, read_csv
from replay.rq1.contracts import entries, quota_for, read_manifest
from replay.rq1.quality import quality, subgroup_scores


class Evaluator:
    def __init__(self, public, restricted, policy, ablation):
        self.manifest = read_manifest(public)
        private = read_manifest(restricted, private=True)
        if private["public_sha256"] != self.manifest["sha256"]:
            raise ValueError("Evaluator labels belong to a different public manifest.")
        frame = read_csv(public / "samples.csv")
        labels = read_csv(restricted / "labels.csv")
        check_ids(frame)
        ids = frame["sample_id"].tolist()
        check_ids(labels, set(ids))
        self.frame = frame
        restricted_rows = labels.set_index("sample_id").loc[ids].astype(int)
        if (
            not restricted_rows["label"].isin([0, 1]).all()
            or not restricted_rows["affected"].isin([0, 1]).all()
        ):
            raise ValueError("RQ1 labels and affected markers must be binary.")
        self.labels = restricted_rows
        self.qualification = private["qualification"]
        self.positions = {key: position for position, key in enumerate(ids)}
        self.membership = entries(
            ids, self.manifest["seed"], self.manifest["pool_percent"]
        )
        self.policy = policy
        self.ablation = ablation
        self.clock = 0
        self.sealed = 0
        self.ledger = None
        self.reported = False

    def dispatch(self, message):
        if self.reported:
            raise ValueError("Evaluator session has already finished.")
        action = message["action"]
        if action == "start":
            if self.ledger is not None or (
                message["manifest"],
                message["policy"],
                message["ablation"],
            ) != (self.manifest["sha256"], self.policy, self.ablation):
                raise ValueError("Evaluator identity or session mismatch.")
            self.ledger = Ledger(
                self.membership, self.manifest, self.labels, self.ablation
            )
            return self.ledger.state()
        if self.ledger is None:
            raise ValueError("Evaluator has not been started.")
        if action == "advance":
            tick = message["tick"]
            if type(tick) is not int or not self.clock <= tick <= len(self.frame):
                raise ValueError(
                    "Replay clock must be monotone and inside the episode."
                )
            self.clock = tick
            return self.ledger.advance(tick)
        if action == "seal":
            return self.seal(message["ordinal"])
        if action == "reserve":
            pool, keys = message["pool"], message["samples"]
            if pool == "verify" and self.policy not in {"B3", "B4"}:
                raise ValueError(
                    "This policy is not allowed to request verification labels."
                )
            if pool != "verify" and self.policy == "B0":
                raise ValueError("B0 is not allowed to open labels.")
            if any(
                self.positions.get(key, len(self.frame)) >= self.sealed for key in keys
            ):
                raise ValueError("Cannot open labels outside sealed evidence.")
            return self.ledger.reserve(
                message["request"], pool, keys, self.clock, message["deadline"]
            )
        if action == "cancel":
            return self.ledger.cancel(message["request"], self.clock)
        if action == "report":
            if (
                self.clock != len(self.frame)
                or self.sealed != len(self.frame)
                or self.ledger.active
            ):
                raise ValueError(
                    "The Evaluator reports only once the episode and label requests have closed."
                )
            self.reported = True
            return self.report()
        raise ValueError("Unsupported Evaluator operation.")

    def seal(self, ordinal):
        window = self.manifest["windows"][ordinal - 1]
        if (
            window["start"] != self.sealed
            or window["end"] != self.clock
            or window["ordinal"] != ordinal
        ):
            raise ValueError(
                "Evaluator windows must be sealed once, in order, at their planned end."
            )
        self.sealed = window["end"]
        if self.policy != "B5":
            return {}
        result = self.window_quality(window)
        reference = self.manifest["reference"]
        return {
            "trigger": result["error"] - reference["errors"] / reference["rows"]
            > self.manifest["policy"]["delta_harm"]
        }

    def window_quality(self, window):
        bounds = slice(window["start"], window["end"])
        labels = self.labels["label"].iloc[bounds].to_numpy()
        scores = self.frame["probability"].iloc[bounds].astype(float).to_numpy()
        return quality(
            labels,
            scores,
            self.manifest["threshold"],
            self.manifest["policy"]["gate"]["metric"],
        )

    def report(self):
        reference = self.manifest["reference"]
        ref_error = reference["errors"] / reference["rows"]
        policy = self.manifest["policy"]
        windows = []
        for window in self.manifest["windows"]:
            result = self.window_quality(window)
            windows.append(
                {
                    "ordinal": window["ordinal"],
                    **result,
                    "harm": result["error"] - ref_error > policy["delta_harm"],
                    "stressed_rows": int(
                        self.labels["affected"]
                        .iloc[window["start"] : window["end"]]
                        .sum()
                    ),
                }
            )
        eligible = self.labels["available_at"].between(0, len(self.frame))
        totals = {}
        for pool in ("verify", "train", "gate"):
            keys = [
                key
                for key, (assigned, _) in self.membership.items()
                if assigned == pool
            ]
            labels = self.labels.loc[keys, "label"]
            delivered = labels.loc[eligible.loc[keys]]
            totals[pool] = {
                "ground_truth_rows": len(labels),
                "ground_truth_positives": int(labels.sum()),
                "available_rows": len(delivered),
                "available_positives": int(delivered.sum()),
                "available_prevalence_gap": float(delivered.mean() - labels.mean())
                if len(delivered)
                else None,
            }
        overall = self.window_quality({"start": 0, "end": len(self.frame)})
        report = {
            "windows": windows,
            "overall": overall,
            "feedback_bias": totals,
            "qualification": self.qualification,
        }
        # All policies replay the same Champion predictions. B0 carries the shared scores.
        if (
            self.manifest["scope"] == "benchmark"
            and self.manifest["model"] == "diabetes-logreg"
            and self.policy == "B0"
        ):
            report["subgroups"] = subgroup_scores(
                self.frame,
                self.labels["label"].to_numpy(),
                self.frame["probability"].astype(float).to_numpy()
                >= self.manifest["threshold"],
            )
        return report


class Ledger:
    def __init__(self, membership, manifest, labels, ablation):
        self.membership = membership
        self.quota = quota_for(membership, manifest, ablation)
        self.labels = labels
        self.final_tick = manifest["windows"][-1]["end"]
        self.active = {}
        self.receipts = {}
        self.ordered_ids = set()
        self.used = dict.fromkeys(self.quota, 0)
        self.held = dict.fromkeys(self.quota, 0)
        self.log = []

    def state(self):
        return {
            "quota": self.quota.copy(),
            "used": self.used.copy(),
            "held": self.held.copy(),
        }

    def record(self, operation, request, pool, amount, tick):
        self.log.append(
            {
                "operation": operation,
                "request": request,
                "pool": pool,
                "amount": amount,
                "tick": tick,
            }
        )
        return self.log[-1]

    def reserve(self, request, pool, keys, clock, deadline):
        checksum = json_digest([pool, keys, deadline])
        if request in self.receipts:
            old_checksum, response = self.receipts[request]
            if checksum != old_checksum:
                raise ValueError("Idempotency conflict for the same Replay request.")
            return response
        if pool not in self.quota or not keys or len(keys) != len(set(keys)):
            raise ValueError("Invalid Replay label request.")
        if type(deadline) is not int or not clock <= deadline <= self.final_tick:
            raise ValueError("Invalid Replay request deadline.")
        if len(keys) > self.quota[pool] - self.held[pool] - self.used[pool]:
            raise ValueError("Replay label budget exceeded.")
        if any(
            self.membership.get(key, (None,))[0] != pool or key in self.ordered_ids
            for key in keys
        ):
            raise ValueError(
                "Samples must belong to the requested pool and may only be reserved once."
            )
        self.ordered_ids.update(keys)
        self.held[pool] += len(keys)
        pending = {}
        for key, due in self.labels.loc[keys, "available_at"].items():
            if 0 <= due <= deadline:
                pending[key] = max(clock, int(due))
        self.active[request] = {
            "pool": pool,
            "remaining": len(keys),
            "delivery": pending,
            "deadline": deadline,
        }
        response = {
            "entry": self.record("reserve", request, pool, len(keys), clock),
            **self.state(),
        }
        self.receipts[request] = (checksum, response)
        return response

    def advance(self, tick):
        due = []
        for request, item in self.active.items():
            due.extend(
                (at, 0, request, key)
                for key, at in item["delivery"].items()
                if at <= tick
            )
            if item["deadline"] <= tick:
                due.append((item["deadline"], 1, request, ""))
        result = []
        for at, expiry, request, key in sorted(due):
            item = self.active[request]
            pool = item["pool"]
            if expiry:
                if item["remaining"]:
                    self.held[pool] -= item["remaining"]
                    result.append(
                        self.record("release", request, pool, item["remaining"], at)
                    )
                del self.active[request]
                continue
            self.held[pool] -= 1
            self.used[pool] += 1
            item["remaining"] -= 1
            del item["delivery"][key]
            result.append(
                {
                    **self.record("commit", request, pool, 1, at),
                    "sample_id": key,
                    "label": int(self.labels.at[key, "label"]),
                }
            )
        return {"events": result, **self.state()}

    def cancel(self, request, clock):
        item = self.active.pop(request, None)
        events = []
        if item and item["remaining"]:
            self.held[item["pool"]] -= item["remaining"]
            events.append(
                self.record("release", request, item["pool"], item["remaining"], clock)
            )
        return {"events": events, **self.state()}


def serve(evaluator, incoming, outgoing):
    for line in incoming:
        try:
            response = {"result": evaluator.dispatch(json.loads(line))}
        except (ValueError, KeyError, TypeError, IndexError) as exc:
            response = {"error": str(exc)}
        outgoing.write(
            json.dumps(response, allow_nan=False, separators=(",", ":")) + "\n"
        )
        outgoing.flush()

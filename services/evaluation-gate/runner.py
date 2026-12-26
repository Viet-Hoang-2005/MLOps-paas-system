"""Score the same sealed inputs against the exact serving runtimes."""

import csv
import hashlib
import io
import json
import math
import os
from concurrent.futures import ThreadPoolExecutor
from itertools import groupby, islice
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

DATA_LIMIT = 128 * 1024**2
HTTP_LIMIT = 1024**2
WORKERS = 16


class RejectRedirects(HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


OPENER = build_opener(ProxyHandler({}), RejectRedirects())


def exchange(url, *, body=None, method=None, limit=HTTP_LIMIT, timeout=20):
    request = Request(url, data=body, method=method, headers={"Content-Type": "application/json"} if body else {})
    with OPENER.open(request, timeout=timeout) as response:
        value = response.read(limit + 1)
    if len(value) > limit:
        raise ValueError("HTTP response exceeded the allowed size.")
    return value


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def rows(ref, spec):
    data = exchange(ref["url"], limit=DATA_LIMIT, timeout=90)
    if hashlib.sha256(data).hexdigest() != ref["sha256"]:
        raise ValueError("Input checksum mismatch.")
    source = csv.DictReader(io.StringIO(data.decode("utf-8"), newline=""))
    if source.fieldnames != [*spec["features"], "Label"]:
        raise ValueError("Unexpected Gate CSV columns.")
    raw_to_binary = {name: int(key) for key, name in spec["class_mapping"].items()}
    for row in source:
        if None in row or any(value is None for value in row.values()):
            raise ValueError("Malformed Gate CSV row.")
        label = raw_to_binary[row.pop("Label")]
        for key in spec["numeric_features"]:
            value = float(row[key])
            if not math.isfinite(value):
                raise ValueError("Numerical input is not finite.")
            row[key] = value
        yield row, label


def health(target, project_id):
    raw = exchange(target["url"] + "/health", body=b"{}" if target["dl"] else None)
    result = json.loads(raw)
    if (
        result.get("model_loaded") is not True
        or result.get("project_id") != project_id
        or result.get("model_version_id") != target["version"]
    ):
        raise ValueError("Runtime readiness or identity check failed.")


class InputRejected(ValueError):
    pass


def score(target, spec, features):
    body = {"features": features, "model_version_id": target["version"]}
    payload = canonical({"payload": body} if target["dl"] else body)
    try:
        result = json.loads(exchange(target["url"] + "/predict", body=payload))
    except HTTPError as exc:
        if exc.code == 422:
            raise InputRejected from None
        raise
    p, threshold, mapping = result.get("positive_class_probability"), target["threshold"], spec["class_mapping"]
    predicted = int(type(p) in (int, float) and p >= threshold)
    if (
        type(p) not in (int, float)
        or not 0 <= p <= 1
        or result.get("success") is not True
        or result.get("project_id") != spec["project_id"]
        or result.get("model_version_id") != target["version"]
        or result.get("decision_threshold") != threshold
        or result.get("calibration_version") != target["calibration"]
        or result.get("class_mapping") != mapping
        or result.get("prediction") != mapping[str(predicted)]
    ):
        raise ValueError("Prediction contract or serving identity mismatch.")
    return p, predicted


def score_dataset(pool, spec, ref, targets):
    source = rows(ref, spec)
    labels = []
    outputs = [[] for _ in targets]
    while batch := list(islice(source, 128)):
        calls = [pool.submit(score, model, spec, row) for row, _ in batch for model in targets]
        for index, (_, label) in enumerate(batch):
            labels.append(label)
            for model_index, result in enumerate(outputs):
                result.append(calls[index * len(targets) + model_index].result())
    return labels, outputs


def metrics(labels, predictions, primary):
    positives = sum(labels)
    negatives = len(labels) - positives
    if not positives or not negatives:
        raise ValueError("Metrics require both classes.")
    recall = sum(label and predicted for label, (_, predicted) in zip(labels, predictions, strict=True)) / positives
    specificity = (
        sum(not label and not predicted for label, (_, predicted) in zip(labels, predictions, strict=True)) / negatives
    )
    brier = math.fsum(
        (probability - label) ** 2 for label, (probability, _) in zip(labels, predictions, strict=True)
    ) / len(labels)
    if primary == "balanced_accuracy":
        value = (recall + specificity) / 2
    elif primary == "average_precision":
        ranks = sorted(zip((p for p, _ in predictions), labels, strict=True), reverse=True)
        tp = count = 0
        contributions = []
        for _, group in groupby(ranks, key=lambda pair: pair[0]):
            tied = list(group)
            new_positives = sum(label for _, label in tied)
            tp += new_positives
            count += len(tied)
            contributions.append(new_positives * tp / count)
        value = math.fsum(contributions) / positives
    else:
        raise ValueError("Unsupported primary Gate metric.")
    return {"primary": value, "recall": recall, "fnr": 1 - recall, "brier": brier}


def evaluation(pool, spec):
    targets = [spec["candidate"], spec["champion"]]
    result = {}
    for role in ("gate", "historical_holdout"):
        labels, outputs = score_dataset(pool, spec, spec[role], targets)
        positives = sum(labels)
        if not 0 < positives < len(labels) or (
            role == "gate" and (len(labels) < spec["min_rows"] or positives < spec["min_positives"])
        ):
            return {"status": "hold", "reason": f"insufficient_{role}_support"}
        scores = [metrics(labels, output, spec["metric"]) for output in outputs]
        result[role] = {"candidate": scores[0], "champion": scores[1], "rows": len(labels), "positives": positives}
    return {"status": "scored", **result}


def baseline(pool, spec):
    reference_labels, (reference,) = score_dataset(pool, spec, spec["reference"], [spec["candidate"]])
    calibration_labels, (calibration,) = score_dataset(pool, spec, spec["calibration"], [spec["candidate"]])
    if not reference or set(calibration_labels) != {0, 1}:
        raise ValueError("Missing Reference or Calibration support.")
    return {
        "status": "scored",
        "predictions": [predicted for _, predicted in reference],
        "reference_errors": sum(
            label != predicted for label, (_, predicted) in zip(reference_labels, reference, strict=True)
        ),
        "calibration": [[p, label] for (p, _), label in zip(calibration, calibration_labels, strict=True)],
    }


def main():
    if spec_url := os.environ.get("CT_GATE_SPEC_URL"):
        headers = {"Authorization": f"Bearer {os.environ['CT_GATE_SPEC_TOKEN']}"}
        request = Request(spec_url, headers=headers)
        with OPENER.open(request, timeout=20) as response:
            content = response.read(HTTP_LIMIT + 1)
        if len(content) > HTTP_LIMIT:
            raise ValueError("Gate spec exceeds the allowed size.")
        spec = json.loads(content)
    else:
        spec = json.loads(os.environ["CT_GATE_SPEC"])
    try:
        health(spec["candidate"], spec["project_id"])
        if spec["operation"] == "gate":
            health(spec["champion"], spec["project_id"])
        with ThreadPoolExecutor(max_workers=WORKERS) as pool:
            result = evaluation(pool, spec) if spec["operation"] == "gate" else baseline(pool, spec)
    except Exception as exc:
        result = {"status": "error", "reason": type(exc).__name__}
    output = canonical({**result, "attempt": spec["attempt"], "candidate": spec["candidate"]["version"]})
    exchange(spec["result_url"], body=output, method="PUT", timeout=60)
    checksum = hashlib.sha256(output).hexdigest()
    if path := os.environ.get("CT_GATE_CHECKSUM_PATH"):
        Path(path).write_text(checksum, encoding="ascii")
    print(checksum, flush=True)


if __name__ == "__main__":
    main()

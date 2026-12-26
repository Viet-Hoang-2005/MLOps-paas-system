import importlib.util
import hashlib
import json
from io import BytesIO
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location("ct_gate_runner", Path(__file__).parents[1] / "runner.py")
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


def test_average_precision_uses_the_same_rank_for_tied_scores():
    labels = [0, 1, 1, 0]
    predictions = [(.9, 1), (.9, 1), (.6, 1), (.1, 0)]
    metrics = runner.metrics(labels, predictions, "average_precision")
    assert metrics["primary"] == pytest.approx((.5 + 2 / 3) / 2)
    assert metrics["recall"] == 1
    assert metrics["fnr"] == 0
    assert runner.metrics(labels, predictions, "balanced_accuracy")["primary"] == .75


def test_gate_fails_closed_on_prediction_from_another_version(monkeypatch):
    response = {
        "success": True, "model_version_id": "other", "project_id": "project", "positive_class_probability": .8,
        "decision_threshold": .5, "calibration_version": "cal", "class_mapping": {"0": "negative", "1": "positive"},
        "prediction": "positive",
    }
    monkeypatch.setattr(runner, "exchange", lambda *args, **kwargs: json.dumps(response).encode())
    target = {"url": "http://worker:5001", "version": "expected", "threshold": .5, "calibration": "cal", "dl": False}
    with pytest.raises(ValueError, match="contract"):
        runner.score(target, {"project_id": "project", "class_mapping": response["class_mapping"]}, {"x": 1})
    response["model_version_id"] = target["version"]
    assert runner.score(target, {"project_id": "project", "class_mapping": response["class_mapping"]}, {"x": 1}) == (.8, 1)


def test_gate_holds_on_hidden_support_shortfall(monkeypatch):
    monkeypatch.setattr(runner, "score_dataset", lambda *_: ([1, 0], [[(.8, 1), (.2, 0)]] * 2))
    spec = {"gate": {}, "candidate": {}, "champion": {}, "min_rows": 4, "min_positives": 1}
    assert runner.evaluation(None, spec) == {"status": "hold", "reason": "insufficient_gate_support"}


def test_argo_runner_loads_scoped_spec_and_writes_uploaded_result_checksum(monkeypatch, tmp_path):
    spec = {
        "attempt": "attempt", "candidate": {"version": "candidate"}, "project_id": "project",
        "operation": "baseline", "result_url": "https://storage/result",
    }
    target = tmp_path / "sha256"
    monkeypatch.setenv("CT_GATE_SPEC_URL", "http://control-plane/spec")
    monkeypatch.setenv("CT_GATE_SPEC_TOKEN", "scoped-token")
    monkeypatch.setenv("CT_GATE_CHECKSUM_PATH", str(target))

    def open_spec(request, timeout):
        assert request.full_url == "http://control-plane/spec"
        assert request.get_header("Authorization") == "Bearer scoped-token"
        return BytesIO(json.dumps(spec).encode())

    monkeypatch.setattr(runner.OPENER, "open", open_spec)
    monkeypatch.setattr(runner, "health", lambda *_: None)
    monkeypatch.setattr(runner, "baseline", lambda *_: {"status": "scored"})
    uploaded = []

    def upload(url, *, body, method, timeout):
        assert url == spec["result_url"]
        assert method == "PUT"
        uploaded.append(body)

    monkeypatch.setattr(runner, "exchange", upload)
    runner.main()
    assert json.loads(uploaded[0]) == {"status": "scored", "attempt": "attempt", "candidate": "candidate"}
    assert target.read_text() == hashlib.sha256(uploaded[0]).hexdigest()


@pytest.mark.parametrize("operation", ["gate", "baseline"])
def test_rejected_row_fails_scoring(monkeypatch, operation):
    from urllib.error import HTTPError

    model = {"url": "http://worker", "version": "v", "dl": False}
    spec = {
        "operation": operation, "attempt": "a", "project_id": "p", "candidate": model, "champion": model,
        "gate": {}, "reference": {}, "result_url": "http://storage/result",
    }
    uploaded = []

    def exchange(url, *, body, method=None, **kwargs):
        if method == "PUT":
            uploaded.append(json.loads(body))
            return
        raise HTTPError(url, 422, "private", {}, None)

    monkeypatch.delenv("CT_GATE_SPEC_URL", raising=False)
    monkeypatch.setenv("CT_GATE_SPEC", json.dumps(spec))
    monkeypatch.setattr(runner, "health", lambda *_: None)
    monkeypatch.setattr(runner, "rows", lambda *_: iter([({"days": 15}, 1)]))
    monkeypatch.setattr(runner, "exchange", exchange)
    runner.main()
    assert uploaded == [{"status": "error", "reason": "InputRejected", "attempt": "a", "candidate": "v"}]

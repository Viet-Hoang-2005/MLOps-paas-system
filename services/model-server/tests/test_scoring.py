import asyncio
import uuid
from unittest.mock import AsyncMock, Mock

import httpx
import pytest
from fastapi.testclient import TestClient

from src import api as index

TOKEN = "scoring-token-for-tests"
VERSION = str(uuid.uuid4())
PROJECT = str(uuid.uuid4())
URL = f"/internal/scoring/model-versions/{VERSION}/predict-batch"
RECORD = {
    "id": VERSION,
    "project_id": PROJECT,
    "tenant_id": "t",
    "flavor": "sklearn",
    "endpoint_container_name": "worker",
    "deployment_status": "succeeded",
}
CALIBRATION = {
    "positive_class_probability": 0.9,
    "decision_threshold": 0.5,
    "calibration_version": "v1-" + "a" * 64,
    "class_mapping": {"0": "neg", "1": "pos"},
}


class Reply:
    def __init__(self, status=200, payload=None):
        self.status_code = status
        self.payload = payload if payload is not None else {}
        self.text = ""

    def json(self):
        return self.payload


class Worker:
    """Records every body the gateway sends and answers like a serving pod."""

    def __init__(self, answer=None, delay=0.0):
        self.bodies = []
        self.in_flight = self.peak = 0
        self.delay = delay
        self.answer = answer or (lambda body: Reply(200, {"prediction": "pos", "confidence": 90.0, **CALIBRATION, "model_version_id": VERSION, "engine": "machine-learning-serving"}))

    async def post(self, url, json=None, **kwargs):
        self.bodies.append(json)
        self.in_flight += 1
        self.peak = max(self.peak, self.in_flight)
        try:
            await asyncio.sleep(self.delay)
            result = self.answer(json)
            if isinstance(result, Exception):
                raise result
            return result
        finally:
            self.in_flight -= 1


def body(count=2, **overrides):
    return {
        "scope": "replay",
        "project_id": PROJECT,
        "batch_id": "b1",
        "max_concurrency": 4,
        "items": [{"sample_id": f"s{i}", "features": {"x": i}} for i in range(count)],
        **overrides,
    }


@pytest.fixture
def live(monkeypatch):
    """Every live side-effect channel, replaced by a mock that must stay untouched."""
    producer, counter, histogram, metrics_redis = Mock(), Mock(), Mock(), AsyncMock()
    monkeypatch.setenv("SCORING_SERVICE_TOKEN", TOKEN)
    monkeypatch.delenv("KUBERNETES_SERVICE_HOST", raising=False)
    monkeypatch.setattr(index, "kafka_producer", producer)
    monkeypatch.setattr(index, "paas_predictions_counter", counter)
    monkeypatch.setattr(index, "paas_latency_histogram", histogram)
    monkeypatch.setattr(index, "LOCAL_RUNTIME_METRICS_ENABLED", True)
    monkeypatch.setattr(index, "metrics_redis_client", metrics_redis)
    monkeypatch.setattr(index, "get_model_version_record", lambda *a, **k: dict(RECORD))
    worker = Worker()
    monkeypatch.setattr(index, "worker_client", worker)
    return Mock(producer=producer, counter=counter, histogram=histogram, metrics_redis=metrics_redis, worker=worker)


def post(payload=None, token=TOKEN, **headers):
    if token:
        headers["X-Service-Token"] = token
    return TestClient(index.app).post(URL, json=body() if payload is None else payload, headers=headers)


def assert_no_live_effects(live):
    live.producer.produce.assert_not_called()
    live.counter.labels.assert_not_called()
    live.histogram.labels.assert_not_called()
    live.metrics_redis.eval.assert_not_called()


def test_scores_pinned_version_without_any_live_effect(live):
    response = post()
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["model_version_id"] == VERSION and data["scope"] == "replay"
    assert [r["sample_id"] for r in data["results"]] == ["s0", "s1"]
    assert data["results"][0] == {"sample_id": "s0", "ok": True, "prediction": "pos", "confidence": 90.0, **CALIBRATION}
    assert_no_live_effects(live)


def test_worker_answers_with_its_own_identity(live):
    # The pod falls back to its MODEL_VERSION_ID only when the gateway sends none.
    post()
    assert all("model_version_id" not in b for b in live.worker.bodies)


@pytest.mark.parametrize("headers", [{}, {"token": "wrong"}, {"token": None, "X-API-Key": "key"}, {"token": None, "Authorization": "Bearer jwt"}])
def test_public_credentials_and_bad_token_are_rejected(live, headers):
    response = post(**({"token": None} | headers))
    assert response.status_code == 401
    assert response.json()["detail"]["code"] == "service_token_invalid"
    assert not live.worker.bodies


def test_unconfigured_token_fails_closed(live, monkeypatch):
    monkeypatch.delenv("SCORING_SERVICE_TOKEN")
    assert post(token="").status_code == 503
    assert post(token="anything").status_code == 503


@pytest.mark.parametrize("scope", ["live", "", "REPLAY", None])
def test_unknown_scope_is_rejected(live, scope):
    assert post(body(scope=scope)).status_code == 422
    assert not live.worker.bodies


def test_public_predict_ignores_a_claimed_scope_and_still_publishes(live, monkeypatch):
    sent = Mock()
    monkeypatch.setattr(index, "send_to_redpanda", sent)
    monkeypatch.setattr(index, "get_worker_client", lambda: live.worker)
    index.app.dependency_overrides[index.verify_model_access] = lambda: {"model_record": dict(RECORD)}
    try:
        response = TestClient(index.app).post(
            f"/model-versions/{VERSION}/predict",
            json={"features": {"x": 1}, "scope": "replay"},
            headers={"X-Scoring-Scope": "replay", "X-Service-Token": TOKEN},
        )
    finally:
        index.app.dependency_overrides.clear()
    assert response.status_code == 200
    sent.assert_called_once()


def test_wrong_answering_version_is_rejected(live):
    live.worker.answer = lambda b: Reply(200, {"prediction": "pos", "model_version_id": str(uuid.uuid4())})
    response = post()
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "version_mismatch"
    assert_no_live_effects(live)


def test_worker_that_does_not_name_its_version_is_rejected(live):
    live.worker.answer = lambda b: Reply(200, {"prediction": "pos"})
    assert post().json()["detail"]["code"] == "version_mismatch"


def test_undeployed_version_is_unavailable(live, monkeypatch):
    monkeypatch.setattr(index, "get_model_version_record", lambda *a, **k: {**RECORD, "deployment_status": "stopped"})
    response = post()
    assert response.status_code == 409 and response.json()["detail"]["code"] == "version_unavailable"
    assert not live.worker.bodies


@pytest.mark.parametrize("record", [None, {**RECORD, "project_id": str(uuid.uuid4())}])
def test_unknown_version_or_foreign_project_is_not_found(live, monkeypatch, record):
    monkeypatch.setattr(index, "get_model_version_record", lambda *a, **k: record)
    response = post()
    assert response.status_code == 404 and response.json()["detail"]["code"] == "version_not_found"


def test_registry_outage_is_503(live, monkeypatch):
    monkeypatch.setattr(index, "get_model_version_record", Mock(side_effect=RuntimeError("db")))
    assert post().status_code == 503


@pytest.mark.parametrize("status", [400, 422])
def test_rejected_sample_does_not_fail_the_batch(live, status):
    live.worker.answer = lambda b: Reply(status, {"detail": "Missing features"}) if b["features"]["x"] == 1 else Reply(
        200, {"prediction": "pos", "model_version_id": VERSION}
    )
    results = post().json()["results"]
    assert results[0]["ok"] is True
    assert results[1] == {"sample_id": "s1", "ok": False, "code": "invalid_input"}


@pytest.mark.parametrize("failure", [Reply(500), httpx.ConnectError("down")])
def test_unreachable_or_crashing_worker_is_503(live, failure):
    live.worker.answer = lambda b: failure
    response = post()
    assert response.status_code == 503 and response.json()["detail"]["code"] == "worker_unavailable"
    assert_no_live_effects(live)


def test_concurrency_is_bounded_by_the_request(live):
    live.worker.delay = 0.01
    assert post(body(count=20, max_concurrency=3)).status_code == 200
    assert 1 < live.worker.peak <= 3


def test_duplicate_sample_ids_are_rejected(live):
    payload = body()
    payload["items"][1]["sample_id"] = "s0"
    assert post(payload).status_code == 422


def test_deep_learning_worker_gets_the_wrapped_body(live, monkeypatch):
    monkeypatch.setattr(index, "get_model_version_record", lambda *a, **k: {**RECORD, "flavor": "pytorch"})
    post(body(count=1))
    assert live.worker.bodies == [{"payload": {"features": {"x": 0}}}]

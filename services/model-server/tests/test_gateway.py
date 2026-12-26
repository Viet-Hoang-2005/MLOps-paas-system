import json
import uuid
from unittest.mock import AsyncMock, Mock

import httpx
import jwt
import pytest
from fastapi import BackgroundTasks, HTTPException

from src import api as index
from src import database
from src.routing import serving_engine_for_flavor


class FakeResponse:
    def __init__(self, status_code=200, payload=None, text=""):
        self.status_code = status_code
        self.payload = payload
        self.text = text

    def json(self):
        if isinstance(self.payload, Exception):
            raise self.payload
        return self.payload

    def raise_for_status(self):
        if self.status_code >= 400:
            raise httpx.HTTPStatusError("bad", request=Mock(), response=Mock())


class FakeAsyncClient:
    def __init__(self, get=None, post=None, **kwargs):
        self.get_response = get
        self.post_response = post

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return False

    async def get(self, *args, **kwargs):
        if isinstance(self.get_response, Exception):
            raise self.get_response
        return self.get_response

    async def post(self, *args, **kwargs):
        if isinstance(self.post_response, Exception):
            raise self.post_response
        return self.post_response


class Metric:
    def labels(self, **kwargs):
        return self

    def inc(self):
        return None

    def observe(self, value):
        return None


@pytest.fixture(autouse=True)
def reset_globals(monkeypatch):
    index.JWKS_CACHE.clear()
    monkeypatch.setattr(index, "redis_client", None)
    monkeypatch.setattr(index, "kafka_producer", None)
    monkeypatch.setattr(index, "paas_predictions_counter", Metric())
    monkeypatch.setattr(index, "paas_latency_histogram", Metric())


@pytest.mark.asyncio
async def test_get_public_key_fetches_and_caches(monkeypatch):
    key_data = {"kid": "k", "kty": "RSA"}
    monkeypatch.setattr(
        index.httpx,
        "AsyncClient",
        lambda **kw: FakeAsyncClient(get=FakeResponse(payload={"keys": [key_data]})),
    )
    monkeypatch.setattr(index.RSAAlgorithm, "from_jwk", lambda value: "public")
    assert await index.get_public_key("k") == "public"
    assert await index.get_public_key("k") == "public"


@pytest.mark.asyncio
async def test_get_public_key_failure_returns_none(monkeypatch):
    monkeypatch.setattr(
        index.httpx,
        "AsyncClient",
        lambda **kw: FakeAsyncClient(get=RuntimeError("down")),
    )
    assert await index.get_public_key("k") is None


@pytest.mark.asyncio
async def test_access_public_and_api_key(monkeypatch):
    version = str(uuid.uuid4())
    record = {"tenant_id": "t", "access_mode": "public", "project_pk": 1}
    monkeypatch.setattr(index, "get_model_version_record", lambda *a, **k: record)
    assert (await index.verify_model_access(version, None, None))["auth_type"] == "public"
    record["access_mode"] = "private"
    monkeypatch.setattr(index, "verify_project_api_key", lambda *_: {"tenant_id": "t"})
    assert (await index.verify_model_access(version, "key", None))["auth_type"] == "api_key"


@pytest.mark.asyncio
async def test_access_api_key_invalid_and_cross_tenant(monkeypatch):
    version = str(uuid.uuid4())
    record = {"tenant_id": "t", "access_mode": "private", "project_pk": 1}
    monkeypatch.setattr(index, "get_model_version_record", lambda *a, **k: record)
    monkeypatch.setattr(index, "verify_project_api_key", lambda *_: None)
    with pytest.raises(HTTPException) as exc:
        await index.verify_model_access(version, "bad", None)
    assert exc.value.status_code == 401
    monkeypatch.setattr(index, "verify_project_api_key", lambda *_: {"tenant_id": "other"})
    with pytest.raises(HTTPException) as exc:
        await index.verify_model_access(version, "key", None)
    assert exc.value.status_code == 403


@pytest.mark.asyncio
async def test_access_jwt_success_missing_and_tenant_mismatch(monkeypatch):
    version = str(uuid.uuid4())
    record = {"tenant_id": "t", "access_mode": "private", "project_pk": 1}
    monkeypatch.setattr(index, "get_model_version_record", lambda *a, **k: record)
    with pytest.raises(HTTPException) as exc:
        await index.verify_model_access(version, None, None)
    assert exc.value.status_code == 401
    monkeypatch.setattr(index.jwt, "get_unverified_header", lambda token: {"kid": "k"})
    monkeypatch.setattr(index, "get_public_key", AsyncMock(return_value="public"))
    monkeypatch.setattr(index.jwt, "decode", lambda *a, **k: {"tenant_id": "t", "token_type": "access"})
    assert (await index.verify_model_access(version, None, "Bearer token"))["auth_type"] == "jwt"
    monkeypatch.setattr(index.jwt, "decode", lambda *a, **k: {"tenant_id": "other", "token_type": "access"})
    with pytest.raises(HTTPException) as exc:
        await index.verify_model_access(version, None, "Bearer token")
    assert exc.value.status_code == 403


@pytest.mark.asyncio
async def test_access_jwt_missing_kid_expired_and_invalid(monkeypatch):
    version = str(uuid.uuid4())
    record = {"tenant_id": "t", "access_mode": "private", "project_pk": 1}
    monkeypatch.setattr(index, "get_model_version_record", lambda *a, **k: record)
    monkeypatch.setattr(index.jwt, "get_unverified_header", lambda token: {})
    with pytest.raises(HTTPException) as exc:
        await index.verify_model_access(version, None, "Bearer token")
    assert exc.value.status_code == 401
    monkeypatch.setattr(index.jwt, "get_unverified_header", lambda token: {"kid": "k"})
    monkeypatch.setattr(index, "get_public_key", AsyncMock(return_value="public"))
    monkeypatch.setattr(index.jwt, "decode", Mock(side_effect=jwt.ExpiredSignatureError()))
    with pytest.raises(HTTPException) as exc:
        await index.verify_model_access(version, None, "Bearer token")
    assert exc.value.status_code == 401
    monkeypatch.setattr(index.jwt, "decode", Mock(side_effect=jwt.InvalidTokenError("bad")))
    with pytest.raises(HTTPException) as exc:
        await index.verify_model_access(version, None, "Bearer token")
    assert exc.value.status_code == 401


def test_resolve_worker_url_local_and_kubernetes(monkeypatch):
    monkeypatch.delenv("KUBERNETES_SERVICE_HOST", raising=False)
    assert (
        index.resolve_worker_url(
            {"flavor": "xgboost", "deployment_status": "succeeded", "endpoint_container_name": "worker"}, "/predict"
        )
        == "http://worker:5001/predict"
    )
    assert (
        index.resolve_worker_url(
            {"flavor": "pytorch", "deployment_status": "succeeded", "endpoint_container_name": "worker"}, "/health"
        )
        == "http://worker:5002/health"
    )
    monkeypatch.setenv("KUBERNETES_SERVICE_HOST", "yes")
    assert (
        index.resolve_worker_url(
            {"flavor": "tensorflow", "deployment_status": "succeeded", "endpoint_container_name": "worker"}, "/predict"
        )
        == "http://worker-svc.mlops-paas-serving.svc.cluster.local:5002/predict"
    )
    with pytest.raises(HTTPException) as exc:
        index.resolve_worker_url({"flavor": "sklearn"}, "/predict")
    assert exc.value.status_code == 409


def test_serving_engine_is_derived_from_version_flavor():
    assert serving_engine_for_flavor("pytorch") == "dl"
    assert serving_engine_for_flavor("TensorFlow") == "dl"
    assert serving_engine_for_flavor("xgboost") == "ml"
    assert serving_engine_for_flavor(None) == "ml"


def test_send_to_redpanda_payload_and_failure(monkeypatch):
    producer = Mock()
    monkeypatch.setattr(index, "kafka_producer", producer)
    index.send_to_redpanda(
        "t",
        "p",
        "v",
        {"x": 1},
        "safe",
        prediction_id="pred-123",
        confidence=91.0,
        latency_ms=12.5,
        status_code=200,
        request_id="req-1",
    )
    value = json.loads(producer.produce.call_args.kwargs["value"])
    assert value["tenant_id"] == "t" and value["prediction"] == "safe"
    assert value["project_id"] == "p" and value["model_version_id"] == "v"
    assert value["id"] == "pred-123"
    assert value["prediction_id"] == "pred-123"
    assert value["confidence"] == 91.0
    assert value["latency_ms"] == 12.5
    assert value["status_code"] == 200
    assert value["request_id"] == "req-1"
    producer.produce.side_effect = RuntimeError("down")
    index.send_to_redpanda("t", "p", "v", {}, None)


@pytest.mark.asyncio
async def test_health_proxy_success_and_failure(monkeypatch):
    token = {
        "model_record": {"flavor": "sklearn", "deployment_status": "succeeded", "endpoint_container_name": "worker"}
    }
    monkeypatch.delenv("KUBERNETES_SERVICE_HOST", raising=False)
    monkeypatch.setattr(index, "worker_client", FakeAsyncClient(get=FakeResponse(payload={"status": "healthy"})))
    assert (await index.model_health("v", token))["status"] == "healthy"
    monkeypatch.setattr(index, "worker_client", FakeAsyncClient(get=FakeResponse(500, text="bad")))
    assert (await index.model_health("v", token)).status_code == 500
    monkeypatch.setattr(index, "worker_client", FakeAsyncClient(get=RuntimeError("down")))
    assert (await index.model_health("v", token)).status_code == 503


@pytest.mark.asyncio
@pytest.mark.parametrize("calibrated", [False, True])
async def test_predict_proxy_success_and_background_event(monkeypatch, calibrated):
    metadata = {
        "positive_class_probability": 0.91 if calibrated else None,
        "decision_threshold": 0.8 if calibrated else None,
        "calibration_version": "v1-" + "a" * 64 if calibrated else None,
        "class_mapping": {"0": "safe", "1": "attack"} if calibrated else {},
    }
    record = {
        "id": "version",
        "project_id": "project",
        "tenant_id": "t",
        "flavor": "xgboost",
        "endpoint_container_name": "worker",
        "deployment_status": "succeeded",
    }
    monkeypatch.delenv("KUBERNETES_SERVICE_HOST", raising=False)
    monkeypatch.setattr(
        index,
        "worker_client",
        FakeAsyncClient(
            post=FakeResponse(
                payload={
                    "prediction": "attack",
                    "confidence": 91.0,
                    **(metadata if calibrated else {}),
                    "engine": "machine-learning-serving",
                }
            )
        ),
    )
    tasks = BackgroundTasks()
    response = await index.predict(
        "v",
        Mock(),
        index.InferenceRequest(features={"x": 1}),
        tasks,
        {"model_record": record},
    )
    body = json.loads(response.body)
    assert body["prediction"] == "attack"
    assert "prediction_id" in body
    uuid.UUID(body["prediction_id"])
    assert len(tasks.tasks) == 1
    assert {field: body[field] for field in metadata} == metadata
    assert tasks.tasks[0].kwargs["calibration"] == metadata
    assert tasks.tasks[0].kwargs["prediction_id"] == body["prediction_id"]


@pytest.mark.asyncio
async def test_predict_upstream_and_network_errors(monkeypatch):
    record = {
        "id": "version",
        "project_id": "project",
        "tenant_id": "t",
        "flavor": "xgboost",
        "endpoint_container_name": "worker",
        "deployment_status": "succeeded",
    }
    monkeypatch.delenv("KUBERNETES_SERVICE_HOST", raising=False)
    detail = {"detail": [{"column": "days", "reason": "below_min"}]}
    worker = AsyncMock()
    worker.post.return_value = FakeResponse(422, detail)
    monkeypatch.setattr(index, "worker_client", worker)
    counter = Mock()
    monkeypatch.setattr(index, "paas_predictions_counter", counter)
    tasks = BackgroundTasks()
    response = await index.predict(
        "v",
        Mock(),
        index.InferenceRequest(features={"days": -1}),
        tasks,
        {"model_record": record},
    )
    assert response.status_code == 422
    assert json.loads(response.body) == detail
    assert not tasks.tasks
    worker.post.assert_awaited_once()
    counter.labels.assert_called_once_with(
        tenant_id="t", project_id="project", model_version_id="version", status="error_422"
    )
    counter.labels.return_value.inc.assert_called_once_with()
    request_error = httpx.RequestError("down", request=Mock())
    monkeypatch.setattr(index, "worker_client", FakeAsyncClient(post=request_error))
    with pytest.raises(HTTPException) as exc:
        await index.predict(
            "v",
            Mock(),
            index.InferenceRequest(features={}),
            BackgroundTasks(),
            {"model_record": record},
        )
    assert exc.value.status_code == 503


def test_runtime_factories_fail_closed(monkeypatch):
    monkeypatch.setattr(index.redis, "from_url", Mock(side_effect=RuntimeError("no")))
    monkeypatch.setattr(index, "Producer", Mock(side_effect=RuntimeError("no")))
    assert index.create_redis_client() is None
    assert index.create_kafka_producer() is None


def test_invalidate_model_version_cache():
    fake_redis = Mock()
    fake_redis.delete.return_value = 1
    assert database.invalidate_model_version_cache("v123", fake_redis) is True
    fake_redis.delete.assert_called_once_with("model-version:v123")
    assert database.invalidate_model_version_cache("", fake_redis) is False
    assert database.invalidate_model_version_cache("v123", None) is False


@pytest.mark.asyncio
async def test_predict_network_error_evicts_cache_and_returns_409_if_stopped(
    monkeypatch,
):
    record = {
        "id": "v-stopped",
        "project_id": "proj",
        "tenant_id": "t",
        "flavor": "sklearn",
        "endpoint_container_name": "worker-stopped",
        "deployment_status": "succeeded",
    }
    monkeypatch.delenv("KUBERNETES_SERVICE_HOST", raising=False)
    fake_redis = Mock()
    monkeypatch.setattr(index, "redis_client", fake_redis)

    request_error = httpx.RequestError("Connection refused", request=Mock())
    monkeypatch.setattr(index, "worker_client", FakeAsyncClient(post=request_error))

    stopped_db_record = {
        "id": "v-stopped",
        "project_id": "proj",
        "tenant_id": "t",
        "flavor": "sklearn",
        "endpoint_container_name": None,
        "deployment_status": "stopped",
    }
    monkeypatch.setattr(index, "_fetch_model_version_from_db", lambda vid: stopped_db_record)

    with pytest.raises(HTTPException) as exc:
        await index.predict(
            "v-stopped",
            Mock(),
            index.InferenceRequest(features={}),
            BackgroundTasks(),
            {"model_record": record},
        )

    fake_redis.delete.assert_called_with("model-version:v-stopped")
    assert exc.value.status_code == 409
    assert "stopped" in exc.value.detail.lower()


def test_resolve_worker_url_rejects_stopped_deployment(monkeypatch):
    monkeypatch.delenv("KUBERNETES_SERVICE_HOST", raising=False)
    stopped_record = {
        "flavor": "sklearn",
        "endpoint_container_name": None,
        "deployment_status": "stopped",
    }
    with pytest.raises(HTTPException) as exc:
        index.resolve_worker_url(stopped_record, "/predict")
    assert exc.value.status_code == 409


@pytest.mark.parametrize("status", [None, "pending", "deploying", "failed", "stopped", "unconfirmed", "healthy"])
def test_only_succeeded_runtime_can_be_resolved_without_fallback(monkeypatch, status):
    monkeypatch.delenv("KUBERNETES_SERVICE_HOST", raising=False)
    record = {"deployment_status": status, "flavor": "xgboost", "endpoint_container_name": "runtime"}
    with pytest.raises(HTTPException) as error:
        index.resolve_worker_url(record, "/predict")
    assert error.value.status_code == 409


def test_runtime_health_is_not_a_routing_or_version_selection_gate(monkeypatch):
    monkeypatch.delenv("KUBERNETES_SERVICE_HOST", raising=False)
    record = {
        "deployment_status": "succeeded",
        "health_status": "unhealthy",
        "flavor": "xgboost",
        "endpoint_container_name": "runtime",
    }
    assert index.resolve_worker_url(record, "/predict") == "http://runtime:5001/predict"


def test_publish_inference_event_handles_numpy_scalars_and_arrays():
    import numpy as np

    from src.events import publish_inference_event

    producer = Mock()
    summary = Mock()

    features = {"x": np.float64(1.23), "arr": np.array([1, 2, 3])}
    prediction = np.int64(42)
    confidence = np.float32(0.95)

    publish_inference_event(
        producer,
        summary,
        topic="test-topic",
        tenant_id="t-1",
        project_id="p-1",
        model_version_id="v-1",
        features=features,
        prediction=prediction,
        confidence=confidence,
    )

    summary.failure.assert_not_called()
    summary.recovery.assert_called_once_with("publish")
    producer.produce.assert_called_once()

    call_kwargs = producer.produce.call_args.kwargs
    assert call_kwargs["topic"] == "test-topic"
    deserialized = json.loads(call_kwargs["value"].decode("utf-8"))
    assert deserialized["prediction"] == 42
    assert deserialized["confidence"] == pytest.approx(0.95)
    assert deserialized["features"]["x"] == pytest.approx(1.23)
    assert deserialized["features"]["arr"] == [1, 2, 3]


def test_parse_worker_prediction_normalizes_numpy_and_tensors():
    import numpy as np

    from src.inference import parse_worker_prediction

    data = {
        "prediction": np.array([np.int64(1), np.int64(2)]),
        "confidence": np.float32(0.88),
    }
    pred, conf, engine = parse_worker_prediction(data, "sklearn")
    assert pred == [1, 2]
    assert isinstance(pred[0], int)
    assert conf == pytest.approx(0.88)
    assert isinstance(conf, float)


class RecordingAsyncClient(FakeAsyncClient):
    """Remembers how the worker was called, to assert the wire contract."""

    calls: list = []

    async def get(self, url, **kwargs):
        self.calls.append(("GET", url, kwargs))
        return await super().get(url, **kwargs)

    async def post(self, url, **kwargs):
        self.calls.append(("POST", url, kwargs))
        return await super().post(url, **kwargs)


def _record(flavor):
    return {
        "id": "version",
        "project_id": "project",
        "tenant_id": "t",
        "flavor": flavor,
        "endpoint_container_name": "worker",
        "deployment_status": "succeeded",
    }


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "flavor,port,expected_body",
    [
        ("xgboost", 5001, {"features": {"x": 1}, "model_version_id": "version"}),
        # BentoML wraps arguments by parameter name; a flat body is rejected with 400.
        ("pytorch", 5002, {"payload": {"features": {"x": 1}, "model_version_id": "version"}}),
        ("keras", 5002, {"payload": {"features": {"x": 1}, "model_version_id": "version"}}),
    ],
)
async def test_predict_sends_the_body_shape_each_runtime_expects(monkeypatch, flavor, port, expected_body):
    RecordingAsyncClient.calls = []
    monkeypatch.delenv("KUBERNETES_SERVICE_HOST", raising=False)
    monkeypatch.setattr(
        index,
        "worker_client",
        RecordingAsyncClient(post=FakeResponse(payload={"prediction": "ok", "confidence": None})),
    )
    await index.predict(
        "v", Mock(), index.InferenceRequest(features={"x": 1}), BackgroundTasks(), {"model_record": _record(flavor)}
    )

    method, url, kwargs = RecordingAsyncClient.calls[0]
    assert (method, url) == ("POST", f"http://worker:{port}/predict")
    assert kwargs["json"] == expected_body


@pytest.mark.asyncio
async def test_health_uses_post_for_deep_learning_runtimes_and_get_for_ml(monkeypatch):
    monkeypatch.delenv("KUBERNETES_SERVICE_HOST", raising=False)
    healthy = FakeResponse(payload={"status": "healthy"})

    RecordingAsyncClient.calls = []
    monkeypatch.setattr(index, "worker_client", RecordingAsyncClient(get=healthy, post=healthy))
    assert (await index.model_health("v", {"model_record": _record("pytorch")}))["status"] == "healthy"
    assert RecordingAsyncClient.calls[0][:2] == ("POST", "http://worker:5002/health")
    assert RecordingAsyncClient.calls[0][2]["json"] == {}

    RecordingAsyncClient.calls = []
    assert (await index.model_health("v", {"model_record": _record("sklearn")}))["status"] == "healthy"
    assert RecordingAsyncClient.calls[0][:2] == ("GET", "http://worker:5001/health")


@pytest.mark.asyncio
async def test_nonfinite_json_does_not_become_a_gateway_error(monkeypatch):
    worker = AsyncMock()
    monkeypatch.setattr(index, "worker_client", worker)
    tasks = BackgroundTasks()
    response = await index.predict(
        "v", Mock(), index.InferenceRequest(features={"days": float("inf")}), tasks, {"model_record": _record("sklearn")}
    )
    worker.post.assert_not_awaited()
    assert response.status_code == 422
    assert json.loads(response.body) == {"detail": [{"column": "days", "reason": "non_finite"}]}
    assert not tasks.tasks

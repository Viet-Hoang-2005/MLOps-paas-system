import asyncio
import math
import os
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any

import httpx
import jwt
import redis
import redis.asyncio as async_redis
from confluent_kafka import Producer
from fastapi import (
    BackgroundTasks,
    Depends,
    FastAPI,
    Header,
    HTTPException,
    Request,
    Security,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.security import APIKeyHeader
from jwt.algorithms import RSAAlgorithm
from prometheus_client import Counter, Histogram
from prometheus_fastapi_instrumentator import Instrumentator
from redis.sentinel import Sentinel
from starlette.datastructures import Headers

from src import auth as auth_service
from src import scoring
from src.events import publish_inference_event
from src.inference import parse_worker_prediction, prediction_metadata
from src.jwks_cache import JwksKeyCache
from src.logging_utils import (
    RequestLoggingMiddleware,
    Summary,
    bind_context,
    configure,
    current_context,
    get_logger,
    log_event,
    reset_context,
)
from src.logging_utils import request_id as validated_request_id
from src.prometheus_metrics import metrics_response
from src.routing import build_worker_payload, resolve_worker_url, serving_engine_for_flavor
from src.runtime_metrics import record_request
from src.schemas import InferenceRequest

logger = get_logger(__name__)
publication_summary = Summary(logger, "inference_enqueue_summary")
jwks_summary = Summary(logger, "jwks_fetch_summary")

from src.database import (  # noqa: E402  # Initialize log summaries before database import.
    _fetch_model_version_from_db,
    cache_summary,
    get_model_version_record,
    get_project_champion_record,
    invalidate_model_version_cache,
    model_registry_engine,
    verify_project_api_key,
)

CONTROL_PLANE_INTERNAL_URL = os.environ.get("CONTROL_PLANE_INTERNAL_URL", "http://control-plane:8000").rstrip("/")
JWKS_URL = os.environ.get("JWKS_URL") or f"{CONTROL_PLANE_INTERNAL_URL}/api/auth/.well-known/jwks.json"
REDPANDA_BROKERS = os.environ.get("REDPANDA_BROKERS", "redpanda:9092")
KAFKA_TOPIC = os.environ.get("KAFKA_TOPIC", "mlops_paas_production_data")
REDIS_URL = os.environ.get("REDIS_URL", "redis://redis-cache:6379/0")
REDIS_CONNECTION_MODE = os.environ.get("REDIS_CONNECTION_MODE", "direct")
LOCAL_RUNTIME_METRICS_ENABLED = os.environ.get("LOCAL_RUNTIME_METRICS_ENABLED", "false").lower() == "true"
# A prediction request carries one record of features; anything larger is refused before it is parsed.
MAX_REQUEST_BODY_BYTES = int(os.environ.get("MAX_REQUEST_BODY_BYTES", str(1024 * 1024)))
WORKER_MAX_CONNECTIONS = int(os.environ.get("WORKER_MAX_CONNECTIONS", "200"))
WORKER_MAX_KEEPALIVE_CONNECTIONS = int(os.environ.get("WORKER_MAX_KEEPALIVE_CONNECTIONS", "50"))
PREDICT_TIMEOUT_SECONDS = 60.0
HEALTH_TIMEOUT_SECONDS = 10.0


def _redis_password_options():
    password = os.environ.get("REDIS_PASSWORD")
    return {"password": password} if password else {}


def _redis_connection():
    if REDIS_CONNECTION_MODE == "direct":
        return redis.from_url(REDIS_URL, socket_connect_timeout=2, socket_timeout=2, **_redis_password_options())
    if REDIS_CONNECTION_MODE != "sentinel":
        raise ValueError("REDIS_CONNECTION_MODE must be direct or sentinel")
    addresses = os.environ.get("REDIS_SENTINEL_HOSTS", "")
    hosts = []
    for address in addresses.split(","):
        if address.strip():
            host, _, port = address.strip().partition(":")
            hosts.append((host, int(port or "26379")))
    master_name = os.environ.get("REDIS_SENTINEL_MASTER_NAME", "")
    password = os.environ.get("REDIS_PASSWORD", "")
    sentinel_password = os.environ.get("REDIS_SENTINEL_PASSWORD", "")
    if len(hosts) < 3 or not all((master_name, password, sentinel_password)):
        raise ValueError("Redis Sentinel requires three hosts, master name and both credentials")
    sentinel = Sentinel(hosts, sentinel_kwargs={"password": sentinel_password, "socket_timeout": 2}, socket_timeout=2)
    return sentinel.master_for(master_name, db=0, password=password)


def create_redis_client():
    try:
        client = _redis_connection()
        client.ping()
        log_event(logger, "INFO", "redis_connected", "Redis connection established")
        return client
    except ValueError:
        raise
    except Exception as exc:
        log_event(
            logger,
            "ERROR",
            "redis_connection_failed",
            "Redis connection failed",
            error_type=type(exc).__name__,
        )
        if REDIS_CONNECTION_MODE == "sentinel":
            raise
        return None


def create_kafka_producer():
    try:
        producer = Producer(
            {
                "bootstrap.servers": REDPANDA_BROKERS,
                "client.id": "central-model-server",
                "linger.ms": 5,
            }
        )
        log_event(
            logger,
            "INFO",
            "producer_initialized",
            "Inference event producer initialized",
        )
        return producer
    except Exception as exc:
        log_event(
            logger,
            "ERROR",
            "producer_initialization_failed",
            "Inference event producer initialization failed",
            error_type=type(exc).__name__,
        )
        return None


redis_client = None
metrics_redis_client = None
kafka_producer = None
worker_client: httpx.AsyncClient | None = None


def get_worker_client() -> httpx.AsyncClient:
    """One pooled client for every worker call, so connections are reused across requests."""
    global worker_client
    if worker_client is None:
        worker_client = httpx.AsyncClient(
            limits=httpx.Limits(
                max_connections=WORKER_MAX_CONNECTIONS,
                max_keepalive_connections=WORKER_MAX_KEEPALIVE_CONNECTIONS,
            ),
            timeout=PREDICT_TIMEOUT_SECONDS,
        )
    return worker_client


class BodySizeLimitMiddleware:
    """Refuse oversized bodies, by Content-Length up front and by bytes counted while streaming."""

    def __init__(self, app, max_bytes: int):
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        declared = Headers(scope=scope).get("content-length")
        if declared is not None:
            try:
                too_large = int(declared) > self.max_bytes
            except ValueError:
                return await JSONResponse({"detail": "Invalid Content-Length header."}, status_code=400)(
                    scope, receive, send
                )
            if too_large:
                return await JSONResponse(
                    {"detail": f"Request body is larger than {self.max_bytes} bytes."}, status_code=413
                )(scope, receive, send)
        received = 0

        async def limited_receive():
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.max_bytes:
                    # An HTTPException survives FastAPI's body parsing and becomes a 413.
                    raise HTTPException(status_code=413, detail=f"Request body is larger than {self.max_bytes} bytes.")
            return message

        await self.app(scope, limited_receive, send)


@asynccontextmanager
async def lifespan(app: FastAPI):
    global redis_client, kafka_producer, metrics_redis_client
    configure("model-server")
    redis_client = create_redis_client()
    if LOCAL_RUNTIME_METRICS_ENABLED:
        # A separate, bounded async connection; no blocking Redis IO in predict.
        metrics_redis_client = async_redis.from_url(
            REDIS_URL, socket_timeout=0.2, socket_connect_timeout=0.2, **_redis_password_options()
        )
    kafka_producer = create_kafka_producer()
    get_worker_client()
    try:
        yield
    finally:
        global worker_client
        if worker_client is not None:
            await worker_client.aclose()
            worker_client = None
        if metrics_redis_client is not None:
            await metrics_redis_client.aclose()
            metrics_redis_client = None
        try:
            if kafka_producer:
                kafka_producer.flush(timeout=5.0)
        finally:
            publication_summary.close()
            jwks_summary.close()
            cache_summary.close()


app = FastAPI(
    title="AI PaaS Model Server Gateway",
    description="Model Server API Gateway handling Authentication, Routing to ML/DL Pods, and Kafka Redpanda Logging.",
    version="1.0.0",
    lifespan=lifespan,
)

# Innermost, so the CORS and logging middlewares still wrap its 413.
app.add_middleware(BodySizeLimitMiddleware, max_bytes=MAX_REQUEST_BODY_BYTES)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-API-Key"],
)
app.add_middleware(RequestLoggingMiddleware, routes=app.router.routes)

paas_predictions_counter = Counter(
    "paas_predictions_total",
    "Total predictions processed",
    ["tenant_id", "project_id", "model_version_id", "status"],
)

paas_latency_histogram = Histogram(
    "paas_prediction_latency_seconds",
    "Latency of prediction requests",
    ["tenant_id", "project_id", "model_version_id"],
)

Instrumentator().instrument(app)
app.add_api_route("/metrics", metrics_response, include_in_schema=False)

JWKS_CACHE: JwksKeyCache = JwksKeyCache()
api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)


async def get_public_key(kid: str):
    return await auth_service.fetch_public_key(
        kid,
        cache=JWKS_CACHE,
        jwks_url=JWKS_URL,
        summary=jwks_summary,
        http_client_factory=httpx.AsyncClient,
        rsa_algorithm=RSAAlgorithm,
    )


async def verify_model_access(
    version_id: str,
    api_key: str = Security(api_key_header),
    authorization: str = Header(None),
):
    return await auth_service.authorize_model_access(
        version_id,
        api_key,
        authorization,
        redis_client=redis_client,
        get_model_version_record=get_model_version_record,
        verify_project_api_key=verify_project_api_key,
        get_public_key=get_public_key,
        jwt_module=jwt,
    )


async def verify_champion_access(
    project_id: str,
    api_key: str = Security(api_key_header),
    authorization: str = Header(None),
):
    return await auth_service.authorize_model_access(
        project_id,
        api_key,
        authorization,
        redis_client=None,
        get_model_version_record=get_project_champion_record,
        verify_project_api_key=verify_project_api_key,
        get_public_key=get_public_key,
        jwt_module=jwt,
    )


def send_to_redpanda(
    tenant_id: str,
    project_id: str,
    model_version_id: str,
    features_dict: dict,
    prediction_result: Any,
    prediction_id: str | None = None,
    confidence: float | None = None,
    latency_ms: float | None = None,
    status_code: int = 200,
    request_id: str | None = None,
    *,
    calibration: dict | None = None,
    observed_at: datetime | None = None,
):
    return publish_inference_event(
        kafka_producer,
        publication_summary,
        KAFKA_TOPIC,
        tenant_id,
        project_id,
        model_version_id,
        features_dict,
        prediction_result,
        prediction_id=prediction_id,
        calibration=calibration,
        observed_at=observed_at,
        confidence=confidence,
        latency_ms=latency_ms,
        status_code=status_code,
        request_id=request_id,
    )


@app.get("/")
async def health_check():
    return {
        "status": "healthy",
        "mode": "central-model-server",
        "model_registry_connected": model_registry_engine is not None,
    }


@app.get("/health/ready")
def readiness():
    from src.readiness import dependency_checks

    checks = dependency_checks(model_registry_engine, _redis_connection, kafka_producer)
    ready = all(value == "ok" for value in checks.values())
    return JSONResponse(
        {"status": "ok" if ready else "unavailable", "checks": checks}, status_code=200 if ready else 503
    )


@app.get("/model-versions/{version_id}/health")
async def model_health(version_id: str, token_payload: dict = Depends(verify_model_access)):
    model_record = token_payload["model_record"]
    worker_url = resolve_worker_url(model_record, "/health")
    resolved_model_version_id = str(model_record.get("id", version_id))

    try:
        client = get_worker_client()
        if serving_engine_for_flavor(model_record.get("flavor")) == "dl":
            # BentoML exposes custom APIs as POST only.
            response = await client.post(worker_url, json={}, timeout=HEALTH_TIMEOUT_SECONDS)
        else:
            response = await client.get(worker_url, timeout=HEALTH_TIMEOUT_SECONDS)
        if response.status_code == 200:
            return response.json()
        # The worker's own response body stays inside the cluster.
        return JSONResponse(
            status_code=response.status_code,
            content={
                "status": "unhealthy",
                "message": f"Worker health returned HTTP {response.status_code}",
            },
        )
    except Exception as exc:
        log_event(
            logger,
            "WARNING",
            "worker_health_unreachable",
            "Worker health probe failed",
            error_type=type(exc).__name__,
        )
        await asyncio.to_thread(invalidate_model_version_cache, resolved_model_version_id, redis_client=redis_client)
        return JSONResponse(
            status_code=503,
            content={
                "status": "unhealthy",
                "model_loaded": False,
                "error": "Cannot reach worker pod.",
            },
        )


@app.get("/projects/{project_id}/champion/health")
async def champion_health(token_payload: dict = Depends(verify_champion_access)):
    return await model_health(str(token_payload["model_record"]["id"]), token_payload)


@app.post("/projects/{project_id}/champion/predict")
async def predict_champion(
    request: Request,
    payload: InferenceRequest,
    background_tasks: BackgroundTasks,
    token_payload: dict = Depends(verify_champion_access),
):
    return await predict(str(token_payload["model_record"]["id"]), request, payload, background_tasks, token_payload)


@app.post(
    "/internal/scoring/model-versions/{version_id}/predict-batch",
    dependencies=[Depends(scoring.verify_service_token)],
)
async def predict_batch_pinned(version_id: str, payload: scoring.ScoringBatchRequest):
    """Service-only scoring of a pinned Version. Never publishes events or live metrics."""
    try:
        uuid.UUID(version_id)
        # No Redis cache: a pinned Version's availability must be read fresh.
        record = await asyncio.to_thread(get_model_version_record, version_id, redis_client=None)
    except ValueError:
        record = None
    except Exception as exc:
        log_event(logger, "ERROR", "scoring_registry_failed", "Registry lookup failed", error_type=type(exc).__name__)
        raise scoring.fail(503, "registry_unavailable", "Model registry is temporarily unavailable.") from None
    return await scoring.score_batch(version_id, payload, record, get_worker_client())


@app.post("/model-versions/{version_id}/predict")
async def predict(
    version_id: str,
    request: Request,
    payload: InferenceRequest,
    background_tasks: BackgroundTasks,
    token_payload: dict = Depends(verify_model_access),
):
    model_record = token_payload["model_record"]
    raw_request_id = request.headers.get("x-request-id") if hasattr(request, "headers") else None
    context = {
        "request_id": validated_request_id(current_context().get("request_id") or raw_request_id),
        "tenant_id": str(model_record["tenant_id"]),
        "project_id": str(model_record["project_id"]),
        "model_version_id": str(model_record["id"]),
    }
    # Only IDs from the authorized registry record enter resource log context.
    # State survives this handler's reset for the outer request middleware.
    if isinstance(getattr(request, "scope", None), dict):
        request.scope.setdefault("state", {})["mlops_log_context"] = context
    token = bind_context(**context)
    try:
        return await _predict(version_id, request, payload, background_tasks, token_payload)
    finally:
        try:
            if LOCAL_RUNTIME_METRICS_ENABLED:
                await record_request(
                    metrics_redis_client, context["tenant_id"], context["project_id"], context["model_version_id"]
                )
        finally:
            reset_context(token)


async def _predict(
    version_id: str,
    request: Request,
    payload: InferenceRequest,
    background_tasks: BackgroundTasks,
    token_payload: dict,
):
    model_record = token_payload["model_record"]
    worker_url = resolve_worker_url(model_record, "/predict")
    features_dict = payload.features
    tenant_id = model_record["tenant_id"]
    project_id = str(model_record["project_id"])
    resolved_model_version_id = str(model_record["id"])
    prediction_id = str(uuid.uuid4())
    request_id = current_context()["request_id"]
    start_time = time.perf_counter()

    try:
        # HTTPX rejects non-finite JSON before the Version can validate it.
        invalid = [
            {"column": name, "reason": "non_finite"}
            for name, value in features_dict.items() if isinstance(value, float) and not math.isfinite(value)
        ]
        if invalid:
            paas_predictions_counter.labels(
                tenant_id=tenant_id, project_id=project_id, model_version_id=resolved_model_version_id, status="error_422"
            ).inc()
            return JSONResponse(status_code=422, content={"detail": invalid})
        client = get_worker_client()
        worker_payload = build_worker_payload(model_record, features_dict, resolved_model_version_id)
        response = await client.post(
            worker_url,
            json=worker_payload,
            headers={"X-Request-ID": request_id},
            timeout=PREDICT_TIMEOUT_SECONDS,
        )
        latency_ms = round((time.perf_counter() - start_time) * 1000, 2)

        if response.status_code != 200:
            paas_predictions_counter.labels(
                tenant_id=tenant_id,
                project_id=project_id,
                model_version_id=resolved_model_version_id,
                status=f"error_{response.status_code}",
            ).inc()
            if response.status_code >= 500:
                # A worker crash can carry a traceback; callers get a fixed message.
                log_event(
                    logger,
                    "WARNING",
                    "worker_error_response",
                    "Model worker returned a server error",
                    status_code=response.status_code,
                )
                return JSONResponse(
                    status_code=response.status_code,
                    content={"detail": "The model worker failed to process the request."},
                )
            try:
                error_detail = response.json()
            except Exception:
                error_detail = response.text
            return JSONResponse(status_code=response.status_code, content=error_detail)

        worker_result = response.json()
        calibration = prediction_metadata(worker_result)
        prediction_result, confidence, engine = parse_worker_prediction(
            worker_result,
            model_record.get("flavor"),
        )

        paas_predictions_counter.labels(
            tenant_id=tenant_id,
            project_id=project_id,
            model_version_id=resolved_model_version_id,
            status="success",
        ).inc()
        background_tasks.add_task(
            send_to_redpanda,
            tenant_id,
            project_id,
            resolved_model_version_id,
            features_dict,
            prediction_result,
            prediction_id=prediction_id,
            calibration=calibration,
            observed_at=datetime.now(timezone.utc),
            confidence=confidence,
            latency_ms=latency_ms,
            status_code=200,
            request_id=request_id,
        )

        return JSONResponse(
            content={
                "success": True,
                "prediction_id": prediction_id,
                "id": prediction_id,
                "prediction": prediction_result,
                "confidence": confidence,
                **calibration,
                "tenant_id": tenant_id,
                "project_id": project_id,
                "model_version_id": resolved_model_version_id,
                "engine": engine,
            },
            status_code=200,
        )
    except httpx.RequestError as exc:
        paas_predictions_counter.labels(
            tenant_id=tenant_id,
            project_id=project_id,
            model_version_id=resolved_model_version_id,
            status="error_503",
        ).inc()
        # Reactive invalidation: evict stale routing cache immediately
        # Redis and PostgreSQL clients block; keep them off the event loop.
        await asyncio.to_thread(invalidate_model_version_cache, resolved_model_version_id, redis_client=redis_client)

        fresh_record = None
        try:
            fresh_record = await asyncio.to_thread(_fetch_model_version_from_db, resolved_model_version_id)
        except Exception:
            fresh_record = None

        if fresh_record and (
            fresh_record.get("deployment_status") != "succeeded" or not fresh_record.get("endpoint_container_name")
        ):
            current_status = fresh_record.get("deployment_status") or "stopped"
            raise HTTPException(
                status_code=409,
                detail=f"Model deployment is not active (current status: '{current_status}'). Serving container is stopped or unavailable.",
            ) from exc

        raise HTTPException(
            status_code=503,
            detail="Service Unavailable: Cannot reach model serving pod. Routing cache invalidated.",
        ) from exc
    except Exception as exc:
        paas_predictions_counter.labels(
            tenant_id=tenant_id,
            project_id=project_id,
            model_version_id=resolved_model_version_id,
            status="error_500",
        ).inc()
        # The exception text can hold internal addresses, paths or model output; log the type only.
        log_event(
            logger,
            "ERROR",
            "predict_failed",
            "Prediction failed unexpectedly",
            error_type=type(exc).__name__,
            exc_info=True,
        )
        raise HTTPException(
            status_code=500,
            detail=f"Internal error while processing the prediction (request_id: {request_id}).",
        ) from exc
    finally:
        paas_latency_histogram.labels(
            tenant_id=tenant_id,
            project_id=project_id,
            model_version_id=resolved_model_version_id,
        ).observe(time.perf_counter() - start_time)

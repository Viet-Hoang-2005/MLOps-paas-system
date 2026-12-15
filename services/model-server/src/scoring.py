"""Pinned-Version batch scoring for Replay and baseline.

Service-authenticated and never published: no Redpanda event, no live Prometheus
series and no runtime counter. The scope is read only from this route's body.
"""

import asyncio
import hmac
import os
import uuid
from typing import Any, Literal

import httpx
from fastapi import Header, HTTPException
from pydantic import BaseModel, Field, model_validator

from src.inference import parse_worker_prediction, prediction_metadata
from src.logging_utils import get_logger, log_event
from src.routing import build_worker_payload, resolve_worker_url

logger = get_logger(__name__)
MAX_BATCH_ITEMS = 1000
# One cap across all in-flight scoring batches, so a Replay cannot starve live predictions.
_slots = asyncio.Semaphore(int(os.environ.get("SCORING_MAX_IN_FLIGHT", "8")))


class ScoringItem(BaseModel):
    sample_id: str = Field(min_length=1, max_length=128)
    features: dict[str, Any]


class ScoringBatchRequest(BaseModel):
    scope: Literal["replay", "baseline"]
    project_id: uuid.UUID
    batch_id: str = Field(min_length=1, max_length=64)
    max_concurrency: int = Field(default=4, ge=1, le=8)
    items: list[ScoringItem] = Field(min_length=1, max_length=MAX_BATCH_ITEMS)

    @model_validator(mode="after")
    def unique_sample_ids(self):
        if len({item.sample_id for item in self.items}) != len(self.items):
            raise ValueError("sample_id values must be unique inside a batch.")
        return self


def fail(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})


def verify_service_token(x_service_token: str | None = Header(None)) -> None:
    expected = os.environ.get("SCORING_SERVICE_TOKEN", "")
    if not expected:
        raise fail(503, "scoring_disabled", "Scoring is not configured.")
    if not x_service_token or not hmac.compare_digest(x_service_token.encode(), expected.encode()):
        raise fail(401, "service_token_invalid", "A valid service token is required.")


async def _score_item(client, url, record, item, gate):
    async with gate, _slots:
        try:
            response = await client.post(
                url, json=build_worker_payload(record, item.features, None), timeout=60.0
            )
        except httpx.RequestError:
            raise fail(503, "worker_unavailable", "Cannot reach the pinned Version's serving pod.") from None
    if response.status_code >= 500:
        raise fail(503, "worker_unavailable", "The pinned Version's serving pod failed.")
    if response.status_code != 200:
        # The worker's own message can echo input; callers get a fixed code.
        return {"sample_id": item.sample_id, "ok": False, "code": "invalid_input"}
    data = response.json()
    answered = data.get("model_version_id") if isinstance(data, dict) else None
    if str(answered).lower() != str(record["id"]).lower():
        raise fail(409, "version_mismatch", "The serving pod answered for a different Version.")
    prediction, confidence, _ = parse_worker_prediction(data, record.get("flavor"))
    return {
        "sample_id": item.sample_id,
        "ok": True,
        "prediction": prediction,
        "confidence": confidence,
        **prediction_metadata(data),
    }


async def score_batch(version_id: str, payload: ScoringBatchRequest, record: dict[str, Any] | None, client):
    """Score every item against exactly `version_id`; any mismatch or outage fails the whole batch."""
    if not record or str(record["project_id"]) != str(payload.project_id):
        raise fail(404, "version_not_found", "Model version not found.")
    if record.get("deployment_status") != "succeeded" or not record.get("endpoint_container_name"):
        raise fail(409, "version_unavailable", "The pinned Version has no active deployment.")
    url = resolve_worker_url(record, "/predict")
    gate = asyncio.Semaphore(payload.max_concurrency)
    tasks = [asyncio.ensure_future(_score_item(client, url, record, item, gate)) for item in payload.items]
    try:
        results = await asyncio.gather(*tasks)
    except BaseException:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        raise
    log_event(
        logger, "INFO", "scoring_batch", "Pinned batch scored",
        scope=payload.scope, batch_id=payload.batch_id, items=len(results),
    )
    return {"model_version_id": str(record["id"]), "scope": payload.scope, "results": results}

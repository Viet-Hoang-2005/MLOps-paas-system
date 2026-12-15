"""HTTP client for the model-server's service-only pinned Version scoring route."""

import requests
from django.conf import settings


class Stop(Exception):
    """Scoring cannot continue; `reason` is the stop reason shown to the caller."""

    def __init__(self, reason):
        super().__init__(reason)
        self.reason = reason


class Retryable(Exception):
    """The gateway or pod is temporarily unreachable; the same batch can be tried again."""


# (gateway status, error code) -> stop reason. Anything else that is not 200 is a retryable outage.
REFUSALS = {
    (409, "version_unavailable"): "version_unavailable",
    (404, "version_not_found"): "version_unavailable",
    (409, "version_mismatch"): "version_mismatch",
    (401, "service_token_invalid"): "scoring_unavailable",
    (503, "scoring_disabled"): "scoring_unavailable",
}


def _post(url, body, headers, timeout):
    with requests.Session() as http:
        http.trust_env = False
        return http.post(url, json=body, headers=headers, timeout=timeout, allow_redirects=False)


def _code(response):
    try:
        return response.json()["detail"]["code"]
    except (ValueError, KeyError, TypeError):
        return ""


def score_batch(session, items):
    """Score `items` [(sample_key, features)] with the session's pinned Version.

    Returns {sample_key: result}. Raises Stop for a refusal that retrying cannot fix
    and Retryable for an outage.
    """
    if not settings.SCORING_SERVICE_TOKEN:
        raise Stop("scoring_unavailable")
    version_id = session.version.public_id
    url = f"{settings.MODEL_SERVER_INTERNAL_URL}/internal/scoring/model-versions/{version_id}/predict-batch"
    body = {
        "scope": session.scope,
        "project_id": str(session.project.public_id),
        "batch_id": f"{session.public_id}:{session.cursor}",
        "max_concurrency": session.max_concurrency,
        "items": [{"sample_id": key, "features": features} for key, features in items],
    }
    timeout = (settings.SCORING_CONNECT_TIMEOUT_SECONDS, settings.SCORING_READ_TIMEOUT_SECONDS)
    try:
        response = _post(url, body, {"X-Service-Token": settings.SCORING_SERVICE_TOKEN}, timeout)
    except (requests.RequestException, OSError):
        raise Retryable from None
    if response.status_code != 200:
        if reason := REFUSALS.get((response.status_code, _code(response))):
            raise Stop(reason)
        raise Retryable
    try:
        data = response.json()
        results = {row["sample_id"]: row for row in data["results"]}
        answered = str(data["model_version_id"]).lower()
    except (ValueError, KeyError, TypeError):
        raise Retryable from None
    if answered != str(version_id).lower():
        raise Stop("version_mismatch")
    if set(results) != {key for key, _ in items}:
        raise Retryable
    return results

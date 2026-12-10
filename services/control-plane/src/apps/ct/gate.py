"""Gate dispatch and verified result collection."""

import json
import math
import re

from django.conf import settings

from apps.ct.datasets import checksum, read
from ct_statistics import canonical_json
from infrastructure.execution.docker_client import DockerClient
from infrastructure.execution.docker_runtime import create_or_attach_container
from infrastructure.storage.paths import project_prefix
from infrastructure.telemetry.runtime_health import is_dl_flavor


def labels(run, attempt):
    return {
        "mlops_project_id": str(run.project.public_id),
        "mlops_ct_attempt_id": str(attempt.public_id),
        "mlops_tenant_id": str(run.project.owner.tenant_id),
    }


def container_name(attempt):
    return f"ct-gate-{attempt.public_id}"


def result_uri(run, attempt, storage):
    prefix = project_prefix(run.project.owner.tenant_id, run.project.public_id)
    return f"s3://{storage.bucket}/{prefix}/ct/runs/{run.public_id}/{attempt.public_id}/result.json"


def descriptor(deployment, storage):
    version = deployment.version
    artifact = version.artifacts.get(kind="calibration")
    raw = storage.read(artifact.uri, max_bytes=16 * 1024)
    if checksum(raw) != artifact.checksum or deployment.status != "succeeded":
        raise ValueError("Expected a ready deployment with a verified calibration artifact.")
    config = json.loads(raw)
    dl = is_dl_flavor(version.flavor)
    name = f"deploy-{deployment.public_id}"
    host = name if deployment.backend == "docker" else f"{name}-svc.{settings.MODEL_RUNTIME_NAMESPACE}.svc.cluster.local"
    url = f"http://{host}:{5002 if dl else 5001}"
    if deployment.endpoint.runtime_name != name or deployment.endpoint.internal_url != url:
        raise ValueError("Gate must target the exact runtime of this deployment.")
    return {
        "url": url, "dl": dl, "version": str(version.public_id),
        "threshold": config["decision_threshold"], "calibration": config["calibration_version"],
    }


def specification(run, attempt, storage):
    policy = run.decision.policy.config
    model = policy["pilot_model"]
    schema = json.loads(read(storage, run.recipe["files"]["feature_schema.json"], max_bytes=1024**2))
    spec = {
        "operation": attempt.step, "attempt": str(attempt.public_id), "project_id": str(run.project.public_id),
        "features": policy["features"], "numeric_features": schema["numeric_features"],
        "class_mapping": policy["class_mapping"], "candidate": descriptor(run.deployment, storage),
        "result_url": storage.presigned_put(result_uri(run, attempt, storage), expires_in=3600,
                                            content_type="application/json"),
    }
    if attempt.step == "gate":
        spec.update(champion=descriptor(run.expected_deployment, storage), metric=model["gate"]["metric"],
                    min_rows=model["gate"]["rows"], min_positives=model["gate"]["positives"])
        inputs = {"gate": run.recipe["prepared"]["gate"], "historical_holdout": run.recipe["inputs"]["historical_holdout"]}
    else:
        inputs = {role: run.recipe["inputs"][role] for role in ("reference", "calibration")}
    for role, ref in inputs.items():
        spec[role] = {"url": storage.presigned_get(ref["uri"], expires_in=3600), "sha256": ref["sha256"]}
    return spec


def inspect_or_dispatch(run, attempt, storage, client=None):
    if attempt.backend == "argo":
        from apps.ct.argo_gate import inspect_or_dispatch as inspect_argo

        return inspect_argo(run, attempt, storage)
    docker = client or DockerClient()
    expected_labels = labels(run, attempt)
    name = container_name(attempt)
    from docker.errors import NotFound

    try:
        container = docker.client.containers.get(name)
    except NotFound:
        if attempt.workload_uid:
            raise ValueError("The recorded Gate container is missing.")
        spec = specification(run, attempt, storage)
        container = create_or_attach_container(
            docker, name, expected_labels, "",
            error_cls=ValueError, ownership_msg="Gate ownership mismatch.", identity_msg="Gate runtime identity mismatch.",
            missing_msg="Gate runtime missing.", name=name, image=settings.CT_EVALUATION_GATE_IMAGE,
            environment={"CT_GATE_SPEC": canonical_json(spec).decode()}, network=settings.DOCKER_NETWORK_NAME,
            read_only=True, cap_drop=["ALL"], security_opt=["no-new-privileges:true"],
        )
    container.reload()
    actual_labels = container.attrs["Config"].get("Labels") or {}
    if any(actual_labels.get(key) != value for key, value in expected_labels.items()) or (
        attempt.workload_uid and container.id != attempt.workload_uid
    ):
        raise ValueError("Gate runtime ownership changed.")
    state = container.attrs["State"]
    if state["Status"] in {"created", "running", "restarting"}:
        if state["Status"] == "created":
            container.start()
        return container.id, None, ""
    if state["Status"] != "exited" or state["ExitCode"]:
        return container.id, {"status": "error", "reason": "gate_runtime_failed"}, ""
    claimed = container.logs(tail=1).decode().strip()
    result = read_result(run, attempt, storage, claimed)
    return container.id, result, claimed


def read_result(run, attempt, storage, claimed):
    if not re.fullmatch(r"[a-f0-9]{64}", claimed):
        raise ValueError("Gate result checksum is missing.")
    uri = result_uri(run, attempt, storage)
    raw = storage.read(uri, max_bytes=16 * 1024**2)
    result = json.loads(raw)
    if (
        claimed != checksum(raw) or result.get("attempt") != str(attempt.public_id)
        or result.get("candidate") != str(run.candidate.public_id)
    ):
        raise ValueError("Gate result checksum or attempt identity mismatch.")
    return result


def remove(run, attempt, docker=None):
    if attempt.backend == "argo":
        from apps.ct.argo_gate import stop

        return stop(run, attempt)
    from docker.errors import NotFound

    client = docker or DockerClient()
    try:
        container = client.client.containers.get(container_name(attempt))
        actual = container.attrs["Config"].get("Labels") or {}
        if any(actual.get(key) != value for key, value in labels(run, attempt).items()) or (
            attempt.workload_uid and attempt.workload_uid != container.id
        ):
            raise ValueError("Cannot remove a Gate container with different ownership.")
        container.remove(force=True)
    except NotFound:
        pass


def verdict(result, limits):
    status = result.get("status")
    if status in {"hold", "error"}:
        return status, str(result.get("reason", "gate_result_unavailable"))[:100]
    if status != "scored":
        raise ValueError("Unrecognized Gate status.")
    for role in ("gate", "historical_holdout"):
        for side in ("candidate", "champion"):
            values = result[role][side]
            if any(not math.isfinite(values[key]) or not 0 <= values[key] <= 1 for key in ("primary", "recall", "fnr", "brier")):
                raise ValueError("Gate metric is outside its valid range.")
    scored, history = result["gate"], result["historical_holdout"]
    candidate, champion = history["candidate"], history["champion"]
    checks = {
        "minimum_primary_improvement": scored["candidate"]["primary"] - scored["champion"]["primary"],
        "historical_max_primary_loss": champion["primary"] - candidate["primary"],
        "historical_max_recall_loss": champion["recall"] - candidate["recall"],
        "historical_max_brier_increase": candidate["brier"] - champion["brier"],
    }
    for key, value in checks.items():
        limit = limits[key]
        if math.isclose(value, limit, rel_tol=0, abs_tol=1e-12):
            continue
        if (value < limit if key == "minimum_primary_improvement" else value > limit):
            return "fail", key
    return "pass", "gate_passed"

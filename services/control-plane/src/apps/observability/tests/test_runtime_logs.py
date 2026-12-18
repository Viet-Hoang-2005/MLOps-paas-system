import json
import uuid
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
import requests
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from infrastructure.telemetry.runtime_logs import runtime_log_page


@pytest.fixture
def resource(settings):
    settings.LOKI_URL = "http://loki.test:3100"
    return SimpleNamespace(public_id=uuid.uuid4(), backend="argo", created_at=timezone.now() - timedelta(minutes=1))


def response(values):
    return Mock(
        json=lambda: {
            "status": "success",
            "data": {
                "resultType": "streams",
                "result": [
                    {"stream": {"namespace": "mlops-paas-execution", "container": "main"}, "values": values},
                ],
            },
        }
    )


def test_log_pages_use_signed_resource_bound_cursor_and_redact_output(resource, monkeypatch):
    ns = int((timezone.now() - timedelta(seconds=20)).timestamp() * 1_000_000_000)
    get = Mock(return_value=response([[str(ns), "one"], [str(ns), "token=private-value"]]))
    monkeypatch.setattr("infrastructure.telemetry.runtime_logs.requests.get", get)
    first = runtime_log_page(SimpleNamespace(query_params={}), resource, "build", Mock())
    assert first["next_offset"] == 2
    assert "private-value" not in " ".join(first["logs"])
    query = get.call_args.kwargs["params"]["query"]
    assert str(resource.public_id) in query and 'task_kind="build"' in query
    get.return_value = response([[str(ns), "one"], [str(ns), "token=private-value"], [str(ns + 1), "three"]])
    request = SimpleNamespace(query_params={"cursor": first["next_cursor"], "offset": "2"})
    second = runtime_log_page(request, resource, "build", Mock())
    assert second["logs"] == ["three"]
    other = SimpleNamespace(public_id=uuid.uuid4(), backend="argo", created_at=resource.created_at)
    with pytest.raises(ValidationError):
        runtime_log_page(request, other, "build", Mock())


def test_log_outage_keeps_cursor_and_leaves_status_polling_available(resource, monkeypatch):
    monkeypatch.setattr("infrastructure.telemetry.runtime_logs.requests.get", Mock(side_effect=requests.Timeout))
    page = runtime_log_page(SimpleNamespace(query_params={}), resource, "deployment", Mock())
    assert page["logs"] == [] and page["log_error"] == "unavailable"
    again = runtime_log_page(
        SimpleNamespace(query_params={"cursor": page["next_cursor"]}), resource, "deployment", Mock()
    )
    assert again["next_cursor"] == page["next_cursor"]


def test_training_loki_restores_console_progress_with_ansi_and_redaction(resource, monkeypatch):
    ns = int((timezone.now() - timedelta(seconds=20)).timestamp() * 1_000_000_000)
    timestamp = "2026-12-18T11:33:23.096Z [INFO]: "
    prefix = "TERMINAL_PROGRESS "
    color_text = '\x1b[90m━━━\x1b[0m 2.1/2.1 MB "wheel"'
    monkeypatch.setenv("TRAINING_TEST_SECRET", "training-secret-value")

    def console_progress(text, done):
        event = prefix + json.dumps({"text": text, "done": done}, ensure_ascii=False)
        return timestamp + json.dumps(event, ensure_ascii=False)[1:-1]

    malformed = timestamp + prefix + "{invalid}"
    ordinary = timestamp + "Installing collected packages"
    values = [
        console_progress(color_text, False),
        console_progress(color_text + " training-secret-value", True),
        malformed,
        ordinary,
    ]
    get = Mock(return_value=response([[str(ns + i), line] for i, line in enumerate(values)]))
    monkeypatch.setattr("infrastructure.telemetry.runtime_logs.requests.get", get)

    page = runtime_log_page(SimpleNamespace(query_params={}), resource, "training", Mock())

    assert page["next_offset"] == 4
    first, second, *plain = page["logs"]
    assert first.startswith(prefix) and second.startswith(prefix)
    assert json.loads(first.removeprefix(prefix)) == {"text": color_text, "done": False}
    assert json.loads(second.removeprefix(prefix)) == {"text": color_text + " [REDACTED]", "done": True}
    assert plain == [malformed, ordinary]


def test_tampered_cursor_never_reaches_log_backend(resource, monkeypatch):
    get = Mock()
    monkeypatch.setattr("infrastructure.telemetry.runtime_logs.requests.get", get)
    with pytest.raises(ValidationError):
        runtime_log_page(SimpleNamespace(query_params={"cursor": "tampered"}), resource, "training", Mock())
    get.assert_not_called()


def test_docker_keeps_existing_redis_contract(resource, settings):
    resource.backend = "docker"
    fallback = Mock(return_value=(["local output"], 3))
    assert runtime_log_page(SimpleNamespace(query_params={"offset": "2"}), resource, "build", fallback) == {
        "logs": ["local output"],
        "next_offset": 3,
    }
    fallback.assert_called_once_with(resource, 2)


@pytest.mark.django_db
def test_log_api_resolves_tenant_ownership_before_querying_loki(settings, monkeypatch):
    from django.contrib.auth import get_user_model
    from rest_framework.test import APIClient

    from apps.catalog.models import ModelProject
    from apps.deployment.models import Build

    settings.LOKI_URL = "http://loki.test:3100"
    owner = get_user_model().objects.create_user("log-owner@example.test", "test-password")
    other = get_user_model().objects.create_user("log-other@example.test", "test-password")
    project = ModelProject.objects.create(owner=owner, name="task logs")
    build = Build.objects.create(project=project, backend="argo", flavor="sklearn", status="building")
    get = Mock(return_value=response([]))
    monkeypatch.setattr("infrastructure.telemetry.runtime_logs.requests.get", get)
    client = APIClient()
    client.force_authenticate(other)
    assert client.get(f"/api/builds/{build.public_id}/logs/").status_code == 404
    get.assert_not_called()


@pytest.mark.django_db
def test_deployment_runtime_logs_reject_other_tenant(settings, monkeypatch):
    from django.contrib.auth import get_user_model
    from rest_framework.test import APIClient

    from apps.catalog.models import ModelProject
    from apps.deployment.models import Build, Deployment
    from apps.registry.models import ModelVersion

    settings.LOKI_URL = "http://loki.test:3100"
    owner = get_user_model().objects.create_user("runtime-owner@example.test", "test-password")
    other = get_user_model().objects.create_user("runtime-other@example.test", "test-password")
    project = ModelProject.objects.create(owner=owner, name="private runtime")
    version = ModelVersion.objects.create(project=project, version="1")
    build = Build.objects.create(project=project, version=version, flavor="sklearn")
    deployment = Deployment.objects.create(version=version, build=build, backend="argo")
    Deployment.objects.filter(pk=deployment.pk).update(created_at=timezone.now() - timedelta(minutes=1))
    get = Mock(return_value=response([]))
    monkeypatch.setattr("infrastructure.telemetry.runtime_logs.requests.get", get)
    client = APIClient()
    client.force_authenticate(other)
    assert client.get(f"/api/deployments/{deployment.public_id}/runtime-logs/").status_code == 404
    get.assert_not_called()
    client.force_authenticate(owner)
    assert client.get(f"/api/deployments/{deployment.public_id}/runtime-logs/").status_code == 200
    get.assert_called_once()


def test_runtime_log_query_includes_control_plane_namespace(resource, monkeypatch):
    resource.monitor = SimpleNamespace(backend="argo")
    get = Mock(return_value=response([]))
    monkeypatch.setattr("infrastructure.telemetry.runtime_logs.requests.get", get)
    for kind in ("build", "deployment", "drift", "training"):
        runtime_log_page(SimpleNamespace(query_params={}), resource, kind, Mock())
        query = get.call_args.kwargs["params"]["query"]
        assert "mlops-paas-core" in query


def test_deployment_and_serving_queries_are_separate(resource, monkeypatch):
    get = Mock(return_value=response([]))
    monkeypatch.setattr("infrastructure.telemetry.runtime_logs.requests.get", get)
    runtime_log_page(SimpleNamespace(query_params={}), resource, "deployment", Mock())
    assert "mlops-paas-serving" not in get.call_args.kwargs["params"]["query"]
    runtime_log_page(SimpleNamespace(query_params={}), resource, "deployment_runtime", Mock())
    query = get.call_args.kwargs["params"]["query"]
    assert 'namespace=~"mlops-paas-serving"' in query
    assert 'container="model-server"' in query
    assert 'task_kind="deployment"' in query


def test_docker_runtime_cursor_handles_duplicate_timestamps(resource, monkeypatch):
    from apps.deployment.serving.runtime_logs import docker_runtime_page

    resource.backend = "docker"
    resource.external_deployment_id = "container-id"
    timestamp = (timezone.now() - timedelta(seconds=10)).strftime("%Y-%m-%dT%H:%M:%S")
    lines = [f"{timestamp}.123456789Z line-{i}\n".encode() for i in range(501)]
    container = Mock()
    container.logs.side_effect = lambda **kwargs: iter(lines)
    monkeypatch.setattr("apps.deployment.serving.runtime_logs.DockerClient", Mock())
    monkeypatch.setattr("apps.deployment.serving.runtime_logs.owned_container", Mock(return_value=container))
    first = docker_runtime_page(SimpleNamespace(query_params={}), resource)
    assert len(first["logs"]) == 500 and first["has_more"]
    second = docker_runtime_page(SimpleNamespace(query_params={"cursor": first["next_cursor"]}), resource)
    assert second["logs"] == ["line-500"]
    assert not second["has_more"]
    other = SimpleNamespace(public_id=uuid.uuid4(), backend="docker", created_at=resource.created_at)
    with pytest.raises(ValidationError):
        docker_runtime_page(SimpleNamespace(query_params={"cursor": first["next_cursor"]}), other)


def test_append_deployment_log_bypasses_redis_in_production(settings, monkeypatch):
    from apps.deployment.execution import logs as deployment_logs

    settings.LOKI_URL = "http://loki.test:3100"
    redis = Mock()
    monkeypatch.setattr(deployment_logs, "redis_client", lambda: redis)
    deployment = SimpleNamespace(public_id=uuid.uuid4(), backend="argo")
    deployment_logs.append_deployment_log(deployment, "Dispatched argo deployment")
    redis.rpush.assert_not_called()

    deployment_local = SimpleNamespace(public_id=uuid.uuid4(), backend="docker")
    deployment_logs.append_deployment_log(deployment_local, "Local docker deployment")
    redis.rpush.assert_called_once()


def test_append_training_log_bypasses_redis_in_production(settings, monkeypatch):
    from apps.training.jobs import logs as training_logs

    settings.LOKI_URL = "http://loki.test:3100"
    settings.TRAINING_BACKEND = "argo"
    redis = Mock()
    monkeypatch.setattr(training_logs, "redis_client", lambda: redis)
    training_logs.append_training_log(uuid.uuid4(), "Dispatched argo training")
    redis.rpush.assert_not_called()

    settings.TRAINING_BACKEND = "docker"
    training_logs.append_training_log(uuid.uuid4(), "Local docker training")
    redis.rpush.assert_called_once()


def test_only_explicit_progress_records_are_tenant_visible():
    import json
    import logging

    from common.telemetry.logging_utils import JsonFormatter, bind_context, reset_context
    from infrastructure.telemetry.runtime_logs import emit_tenant_log

    task_id = uuid.uuid4()
    formatter = JsonFormatter("control-plane")
    token = bind_context(deployment_id=str(task_id), task_kind="deployment", audience="tenant")
    try:
        logger = logging.getLogger("control_plane.test")
        lines = []
        handler = logging.Handler()
        handler.emit = lambda record: lines.append(formatter.format(record))
        logger.addHandler(handler)
        try:
            logger.warning("internal retry to argo-events")
            emit_tenant_log(logger, "deployment", task_id, "Dispatching argo deployment backend.")
        finally:
            logger.removeHandler(handler)
    finally:
        reset_context(token)
    internal, progress = (json.loads(line) for line in lines)
    assert {"task_id", "task_kind", "audience"}.isdisjoint(internal)
    assert internal["deployment_id"] == str(task_id)
    assert progress["audience"] == "tenant"
    assert (progress["task_kind"], progress["task_id"]) == ("deployment", str(task_id))

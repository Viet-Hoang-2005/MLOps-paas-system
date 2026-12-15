import hashlib
import json
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from django.contrib.auth.models import Permission
from django.core.management import call_command, CommandError
from rest_framework.test import APIClient

from apps.catalog.models import ModelProject

URL = "/api/experiments/resilience/"
START = datetime(2026, 12, 15, tzinfo=UTC)
pytestmark = pytest.mark.django_db


def at(second):
    return (START + timedelta(seconds=second)).isoformat()


@pytest.fixture
def demo(django_user_model, tmp_path):
    owner = django_user_model.objects.create_user("test@example.com", "test")
    owner.user_permissions.add(Permission.objects.get(codename="view_benchmarkreport"))
    project = ModelProject.objects.create(owner=owner, name="rq2-resilience")
    client = APIClient()
    client.force_authenticate(owner)

    def publish(duration=1, *, outcome="passed", variant="quota-burst", **changes):
        path = tmp_path / "evidence.json"
        steps = {"injected": 0, "detected": 1}
        if duration is not None:
            steps.update(restored=2, recovered=2 + duration)
        doc = dict(
            schema_version=1, id=str(uuid4()), project_id=str(project.public_id), owner_id=str(owner.public_id),
            scenario=1, variant=variant, seed=17, revision="pilot", attempt=1, logical_jobs=0,
            warmup=False, outcome=outcome, reason="observed", business_ids={"window_id": str(uuid4())},
            timeline=[{"step": key, "at": at(t)} for key, t in steps.items()],
            invariants=dict(budget=True, unique_job=True, unique_deployment=True, champion=True, cleanup=True),
            invariant_reasons={}, log_refs=["runner.log"],
            probes=[dict(at=at(i), ok=True, version="1", latency_ms=5) for i in range(-30, 56)],
        )
        doc.update(changes)
        raw = json.dumps(doc).encode()
        path.write_bytes(raw)
        args = ["import_resilience", str(path), "--owner", str(owner.public_id), "--checksum", hashlib.sha256(raw).hexdigest()]
        call_command(*args)
        return doc["id"], args

    return client, publish, owner


def test_scoped_immutable_import(demo, django_user_model):
    client, publish, owner = demo
    run, args = publish()
    detail = f"{URL}{run}/"
    call_command(*args)
    assert len(client.get(URL).json()["runs"]) == 1
    assert client.post(detail).status_code == 405
    row = client.get(detail).json()
    assert (row["detection_seconds"], row["impact_seconds"], row["recovery_seconds"]) == (1, 3, 1)
    assert row["grafana_range"]["from"] == int(START.timestamp() - 30) * 1000
    assert client.get(URL, {"from": at(0), "to": at(0)}).json()["runs"]
    assert client.get(URL, {"from": at(1)}).json()["runs"] == []
    for query in ({"owner": "x"}, {"seed": -1}, {"scenario": 6}, {"from": at(2), "to": at(1)}):
        assert client.get(URL, query).status_code == 400
    with pytest.raises(CommandError):
        call_command(*args[:-1], "0" * 64)
    with pytest.raises(CommandError):
        publish(id=run, revision="other")
    other = django_user_model.objects.create_user("other@example.com", "test")
    client.force_authenticate(other)
    assert client.get(URL).status_code == 403
    other.user_permissions.add(Permission.objects.get(codename="view_benchmarkreport"))
    client.force_authenticate(django_user_model.objects.get(pk=other.pk))
    assert client.get(URL).json() == {"runs": [], "aggregates": []}
    assert client.get(detail).status_code == 404
    with pytest.raises(CommandError):
        publish(owner_id=str(other.public_id))


def test_aggregate_nearest_rank_and_scrapes(demo):
    client, publish, _ = demo
    for i in range(1, 21):
        publish(i, seed=i)
    publish(21, warmup=True)
    publish(None, outcome="timeout")
    publish(None, outcome="failed", invariants={"budget": False}, invariant_reasons={"budget": "over quota"})
    publish(None, variant="expired")
    response = client.get(URL, {"variant": "quota-burst"}).json()
    assert response["aggregates"] == [
        dict(scenario=1, variant="quota-burst", n=22, valid_samples=20, failures=1, timeouts=1,
             invariant_violations=1, median_seconds=10.5, p95_seconds=19)
    ]
    for row in response["runs"]:
        if row["outcome"] != "passed":
            assert row["recovery_seconds"] is None
    rejection = client.get(URL, {"variant": "expired"}).json()["runs"][0]
    assert rejection["recovery_seconds"] is None and rejection["handling_seconds"] == 1
    for _ in range(2):
        metrics = client.get("/health/metrics").content.decode()
        assert 'ct_recovery_mttr_seconds_count{scenario="1",variant="quota-burst"} 20.0' in metrics
        assert 'ct_recovery_mttr_seconds_sum{scenario="1",variant="quota-burst"} 210.0' in metrics
        assert 'ct_predict_probes_total{result="success"} 1978.0' in metrics


def test_invalid_traces(demo):
    _, publish, _ = demo
    for changes in ({"variant": "unknown"}, {"scenario": 2}, {"duration": -1}, {"duration": None},
                    {"variant": "expired"}, {"invariants": {}}, {"probes": []},
                    {"timeline": [{"step": "injected", "at": at(0)}] * 2, "outcome": "failed"}):
        with pytest.raises(CommandError):
            publish(**changes)

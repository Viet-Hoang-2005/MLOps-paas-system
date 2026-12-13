from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from types import SimpleNamespace
from uuid import uuid4

import pytest
from django.core.management import call_command
from django.db import close_old_connections, connection
from django.utils import timezone

from apps.catalog.models import ModelProject
from apps.ct.bootstrap import sha256
from apps.ct.datasets import PARTITIONS, RECIPE_FILES
from apps.ct.labeling import digest
from apps.deployment.models import Build, Deployment
from ct_statistics import canonical_json

from .test_core import ObjectStore, jwt_client

pytestmark = pytest.mark.django_db


class Storage(ObjectStore):
    def put(self, key, value, media_type):
        obj = super().put(key, value, media_type)
        obj.checksum = self.compute_sha256(key)
        return obj


@pytest.fixture
def setup(tmp_path, settings, django_user_model, monkeypatch):
    settings.CT_ENABLED = True
    owner = django_user_model.objects.create_user("ct@example.com", "password")
    project = ModelProject.objects.create(owner=owner, name="CT")
    champion = project.versions.create(version="1")
    champion.artifacts.create(kind="calibration", checksum="a" * 64)
    build = Build.objects.create(project=project, version=champion, status="ready")
    project.active_deployment = Deployment.objects.create(build=build, version=champion, status="succeeded")
    project.save()
    store = Storage()
    monkeypatch.setattr("apps.ct.bootstrap.S3Storage", lambda: store)
    monkeypatch.setattr("apps.ct.configuration.capacity", lambda: {
        "cpu_profiles": [{"id": "small", "vcpu": 1, "memory_mb": 1536}],
    })
    source = tmp_path / "snapshot"
    source.mkdir()
    partition = b"x,Label\n1,0\n2,1\n"
    for role in PARTITIONS:
        (source / f"{role}.csv").write_bytes(partition)
    manifest = {
        "files": {f"{role}.csv": {"sha256": sha256(partition)} for role in PARTITIONS},
        "partitions": {role: {"rows": 2} for role in PARTITIONS},
    }
    (source / "manifest.json").write_bytes(canonical_json(manifest))
    for name in RECIPE_FILES:
        (tmp_path / name).write_bytes(b"{}")
    mapping = {"0": "negative", "1": "positive"}
    pin = {"calibration_sha256": "a" * 64, "feature_schema_sha256": sha256(b"{}"),
           "label_mapping_sha256": digest(mapping), "calibration_version": "v1", "decision_threshold": .5}
    minimum = {"rows": 2, "positives": 1}
    model = {
        "champion": pin, "snapshot_id": digest(manifest), "window_size": 512, "m1": 4, "m2": 3,
        "audit_k": 3, "delta_harm": .06, "delta_keep": .02, "tau_disagree": .05,
        "min_positive_labels": 1, "gate": minimum, "retrain": minimum,
    }
    lock = {"models": {"diabetes-logreg": model}, "pool_percent": {"verify": 60, "train": 20, "gate": 20},
            "gate": {}, "operations": {}}
    (tmp_path / "lock.json").write_bytes(canonical_json({**lock, "lock_sha256": digest(lock)}))
    bundle = {"champion": pin, "snapshot_id": digest(manifest), "features": ["x"], "class_mapping": mapping}
    for role, content in (("reference", b"x,prediction\n1,0\n2,1\n"), ("calibration", b"probability,label\n.1,0\n.9,1\n")):
        (tmp_path / f"{role}.csv").write_bytes(content)
        bundle[f"{role}_sha256"] = sha256(content)
    (tmp_path / "manifest.json").write_bytes(canonical_json(bundle))
    entry = {
        "model": "diabetes-logreg", "champion_id": str(champion.public_id),
        "baseline": str(tmp_path / "manifest.json"), "lock": str(tmp_path / "lock.json"),
        "automation_recipe": str(tmp_path), "automation_snapshot": str(source),
        "recipe_id": digest({name: sha256(b"{}") for name in RECIPE_FILES}),
    }
    catalog = tmp_path / "catalog.json"
    catalog.write_bytes(canonical_json({str(project.public_id): [entry]}))
    settings.CT_CONFIGURATION_CATALOG = str(catalog)
    client = jwt_client(owner)
    url = f"/api/projects/{project.public_id}/ct/configuration/"
    payload = {
        "expected_version": 0, "champion_id": str(champion.public_id), "episode": "demo", "mode": "live",
        "window_seconds": 900, "grace_seconds": 120, "verify": 10, "train": 6, "gate": 4, "seed": 1701,
        "deadline": (timezone.now() + timedelta(days=1)).isoformat(), "lock_id": digest(lock), "bundle_id": digest(bundle),
    }

    def put(key="first", **changes):
        return client.put(url, {**payload, **changes}, format="json", HTTP_IDEMPOTENCY_KEY=key)

    return SimpleNamespace(project=project, client=client, url=url, payload=payload, put=put, store=store, entry=entry)


def test_configuration_versions_history_and_receipts(setup):
    s = setup
    first = s.put()
    assert first.status_code == 200
    assert first.json() == {"version": 1, "episode": "demo"}
    assert s.put().json() == first.json()
    assert s.put(seed=7).status_code == 409
    assert s.put("stale", episode="new").status_code == 409
    assert s.put("different", expected_version=1, seed=7).status_code == 409
    assert s.put("same", expected_version=1).json() == first.json()
    assert s.put("next", expected_version=1, episode="new", mode="replay").json()["version"] == 2
    assert s.put().json() == first.json()
    assert s.project.label_budgets.count() == 2
    assert s.project.maintenance_policies.get(is_active=False).serving_periods.get().ends_at
    assert s.project.dataset_snapshots.count() == 4
    state = s.client.get(s.url).json()
    assert state["version"] == 2 and state["current"]["episode"] == "new"
    assert state["current"]["pilot"]["window_size"] == 512
    assert s.put("past", expected_version=2).status_code == 409


@pytest.mark.django_db(transaction=True)
def test_postgres_two_editors_and_lost_response(setup):
    if connection.vendor != "postgresql":
        pytest.skip("Requires PostgreSQL row locks.")
    barrier = Barrier(4)

    def submit(episode):
        close_old_connections()
        try:
            client = jwt_client(setup.project.owner)
            barrier.wait(timeout=20)
            return client.put(setup.url, {**setup.payload, "episode": episode}, format="json",
                              HTTP_IDEMPOTENCY_KEY=episode).status_code
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=4) as pool:
        assert sorted(pool.map(submit, ["one", "two"] * 2)) == [200, 200, 409, 409]
    assert setup.project.maintenance_policies.count() == setup.project.label_budgets.count() == 1
    assert setup.project.ct_command_receipts.count() == 1


def test_command_to_web_automation_keeps_budget_and_pins_cpu(setup):
    s = setup
    call_command("configure_ct", "provision", "--project", str(s.project.public_id),
                 "--lock", s.entry["lock"], "--baseline", s.entry["baseline"], "--model", s.entry["model"],
                 "--episode", "demo", "--seed", "1701", "--deadline", s.payload["deadline"],
                 "--verify", "10", "--train", "6", "--gate", "4")
    state = s.client.get(s.url).json()
    assert state["profiles"] == ["small"] and not state["automation_missing"]
    pair = state["choices"][0]["automation"]
    assert s.put("invalid", expected_version=1, **pair, training_cpu_profile="large").status_code == 400
    assert s.put(expected_version=1, **pair, training_cpu_profile="small").json()["version"] == 2
    assert s.project.label_budgets.count() == 1
    config = s.project.maintenance_policies.get(is_active=True).config
    assert config["training_resources"] == {"vcpu": 1, "memory_mb": 1536}
    result = s.client.get(s.url)
    assert result.json()["current"]["recipe_id"] == pair["recipe_id"]
    for private in [b"uri", b"train.py", b"class_mapping", b"negative", b"champion_pk", b"reference_errors"]:
        assert private not in result.content


def test_access_and_champion(setup, django_user_model, settings):
    s = setup
    stranger = jwt_client(django_user_model.objects.create_user("other@example.com", "password"))
    assert stranger.get(s.url).status_code == stranger.put(s.url).status_code == 404
    assert s.put(champion_id=str(uuid4())).status_code == 409
    assert s.put("").status_code == 400
    other = ModelProject.objects.create(owner=s.project.owner, name="Other", active_deployment=s.project.active_deployment)
    url = f"/api/projects/{other.public_id}/ct/configuration/"
    assert s.client.get(url).json()["champion_id"] is None
    s.project.active_deployment.version.artifacts.update(checksum="b" * 64)
    assert s.client.get(s.url).json()["missing"] == ["catalog"]
    assert s.put().status_code == 400
    s.project.active_deployment = None
    s.project.save()
    assert s.client.get(s.url).json()["missing"] == ["champion"]
    assert s.put().status_code == 409
    settings.CT_ENABLED = False
    assert s.client.get(s.url).status_code == s.put().status_code == 404


@pytest.mark.parametrize("change", [
    {"deadline": "2099-01-01T00:00"}, {"deadline": "2000-01-01T01:00+07:00"}, {"verify": -1},
    {"verify": 0, "train": 0, "gate": 0}, {"verify": 2147483647}, {"window_seconds": 1},
    {"grace_seconds": 3601}, {"threshold": .7}, {"episode": "../data"}, {"bundle_id": "f" * 64},
    {"automation_recipe": "/private"}, {"lock": "/private"}, {"snapshot_id": "b" * 64},
])
def test_invalid_or_untrusted_input(setup, change):
    assert setup.put(**change).status_code == 400
    assert not setup.project.label_budgets.exists()
    assert not setup.store.objects


def test_prerequisites_and_tampering(setup, settings, tmp_path):
    s = setup
    pair = s.client.get(s.url).json()["choices"][0]["automation"]
    settings.DRIFT_EXECUTION_WATCH_ENABLED = False
    assert s.client.get(s.url).json()["missing"] == ["drift"]
    assert s.put().status_code == 400
    settings.DRIFT_EXECUTION_WATCH_ENABLED = True
    settings.LOCAL_DEPLOYMENT_WATCH_ENABLED = False
    assert s.client.get(s.url).json()["automation_missing"] == ["watchers"]
    assert s.put(**pair, training_cpu_profile="small").status_code == 400
    settings.LOCAL_DEPLOYMENT_WATCH_ENABLED = True
    (tmp_path / "train.py").write_bytes(b"changed")
    assert s.client.get(s.url).json()["automation_missing"] == ["pair"]
    assert s.put(**pair, training_cpu_profile="small").status_code == 400
    assert s.put().status_code == 200
    (tmp_path / "reference.csv").write_bytes(b"changed")
    assert s.client.get(s.url).json()["missing"] == ["catalog"]
    assert s.put("bad", expected_version=1, episode="two").status_code == 400
    assert s.project.maintenance_policies.count() == 1

import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from copy import deepcopy
from io import BytesIO
from threading import Barrier
from types import SimpleNamespace
from uuid import uuid4

import pytest
from django.contrib.auth.models import Permission
from django.db import close_old_connections, connection, connections
from rest_framework.test import APIClient

from apps.catalog.datasets.validation import validate_csv
from apps.catalog.models import Dataset, DatasetReference, ModelProject
from apps.ctconfig import baseline, execution, tasks
from apps.ctconfig.models import ConfigRevision
from apps.ctconfig.template import B4
from apps.deployment.models import Build, Deployment
from apps.deployment.serving.rollout_tasks import _sync_ct_champion
from apps.scoring import service
from apps.scoring.models import ScoringSession
from common.contracts.validator import SCHEMA_DIR, validate_dto


class Storage:
    def __init__(self):
        self.objects = {}

    def read(self, uri):
        return self.objects[uri]

    def compute_sha256(self, uri):
        return hashlib.sha256(self.read(uri)).hexdigest()

    def upload_fileobj(self, file, key, content_type, checksum, size):
        self.objects[key] = file.read()
        assert len(self.objects[key]) == size
        assert self.compute_sha256(key) == checksum
        return SimpleNamespace(uri=key)


SCHEMA = {"type": "object", "properties": {"x": {"type": "number"}}}
CSV = b"x,label\n" + b"0,neg\n1,pos\n" * 14
MAPPING = {
    "format": {"delimiter": ","}, "limits": {"max_rows": 28},
    "columns": {
        "features": {"order": ["x"], "numeric": ["x"], "categorical": []},
        "sample_id": {"mode": "row_order"}, "group_id": {"mode": "none"},
        "event_time": {"mode": "row_order"}, "label_time": {"mode": "none"},
        "label": {"name": "label", "negative": "neg", "positive": "pos"},
    },
    "splits": [
        {"purpose": role, "rule": {"type": "row_range", "start": start, "end": end}}
        for role, start, end in (("reference", 0, 2), ("calibration", 2, 4), ("replay", 4, 28))
    ],
}


def champion(project, number, storage):
    version = project.versions.create(version=number)
    for kind, artifact in {
        "input_schema": SCHEMA,
        "calibration": {"calibration_version": "v1-example", "decision_threshold": 0.5},
        "label_mapping": {"0": "neg", "1": "pos"},
    }.items():
        uri = f"fixture/{version.public_id}/{kind}"
        storage.objects[uri] = json.dumps(artifact).encode()
        version.artifacts.create(kind=kind, name=kind, uri=uri, checksum=storage.compute_sha256(uri))
    build = Build.objects.create(project=project, version=version, status="ready")
    project.active_deployment = Deployment.objects.create(build=build, version=version, status="succeeded")
    project.save(update_fields=["active_deployment"])
    return version


def client_for(owner):
    client = APIClient()
    client.force_authenticate(owner)
    return client


@pytest.fixture
def world(settings, django_user_model, monkeypatch):
    settings.CT_ENABLED = settings.CT_SELF_SERVICE_ENABLED = settings.SCORING_ENABLED = True
    store = Storage()
    monkeypatch.setattr("apps.ctconfig.bindings.S3Storage", lambda: store)
    monkeypatch.setattr("apps.ctconfig.tasks.S3Storage", lambda: store)
    @contextmanager
    def open_inputs(_storage, dataset):
        assert dataset.sha256 == hashlib.sha256(CSV).hexdigest()
        yield BytesIO(CSV), None

    monkeypatch.setattr("apps.catalog.datasets.service.open_inputs", open_inputs)
    validated = validate_csv(BytesIO(CSV), MAPPING, SCHEMA)
    assert not validated.errors

    def create(email):
        owner = django_user_model.objects.create_user(email, "password")
        owner.user_permissions.add(*Permission.objects.filter(codename__in=("use_self_service", "run_scoring", "add_dataset")))
        project = ModelProject.objects.create(owner=owner, name="Self-service CT")
        version = champion(project, "initial", store)
        dataset = Dataset.objects.create(
            project=project, version_id=version.public_id, state="ready", file_name="dataset.csv", size_bytes=len(CSV),
            sha256=hashlib.sha256(CSV).hexdigest(), snapshot_digest="a" * 64,
            document=MAPPING, sets=validated.sets, input_schema=SCHEMA,
        )
        doc = deepcopy(B4["document"])
        doc["bindings"].update(champion_version_id=str(version.public_id), dataset_id=str(dataset.public_id))
        return SimpleNamespace(project=project, owner=owner, client=client_for(owner), doc=doc, version=version,
                               url=f"/api/projects/{project.public_id}/ct/configurations/", create=create, store=store)

    return create("self-service-ct@example.com")


def draft(world, document=None, parent=None):
    data = {"document": document or world.doc, "base_revision_id": parent}
    response = world.client.post(world.url + "drafts/", data, format="json")
    assert response.status_code == 201, response.json()
    assert validate_dto("ConfigRevision", response.json()).valid
    return response.json()


def publish(world, row, key="publish"):
    return world.client.post(world.url + row["id"] + "/publish/", {"expected_version": row["version"]},
                             format="json", HTTP_IDEMPOTENCY_KEY=key)


@pytest.mark.django_db
def test_configuration_access_uses_the_project_owners_permissions(world, settings):
    url = f"/api/projects/{world.project.public_id}/ct/configuration/access/"
    access = world.client.get(url).json()
    assert access.pop("live_ct") == access["baseline"]
    assert access.pop("candidate") is False
    assert access.pop("automatic_cutover") is False
    assert "candidate" in access.pop("blocked_reasons")
    assert access == {
        "datasets": True, "revisions": True, "baseline": True, "replay": True, "research": False,
    }
    other = world.create("other-self-service-ct@example.com")
    assert other.client.get(url).status_code == 404
    settings.CT_SELF_SERVICE_ENABLED = False
    access = world.client.get(url).json()
    assert access.pop("live_ct") == access["baseline"]
    assert access.pop("candidate") is False
    assert access.pop("automatic_cutover") is False
    assert "candidate" in access.pop("blocked_reasons")
    assert access == {
        "datasets": True, "revisions": False, "baseline": False, "replay": False, "research": False,
    }


@pytest.mark.django_db
def test_revision_api_form_validation_retry_diff_export_and_import(world):
    data = {"document": world.doc}
    json_result = world.client.post(world.url + "validate/", data, format="json").json()
    form_result = world.client.post(world.url + "validate/", {"document": json.dumps(world.doc)}, format="multipart").json()
    assert json_result == form_result
    assert validate_dto("ConfigValidateResponse", json_result).valid
    row = draft(world)
    response = world.client.post(world.url + row["id"] + "/validate/", {"expected_version": row["version"]}, format="json")
    assert response.json()["state"] == "validated"
    row = response.json()
    first = publish(world, row)
    assert first.status_code == 200, first.json()
    assert publish(world, row).json() == first.json()
    assert publish(world, row, "different-key").json()["code"] == "version_conflict"
    assert publish(world, first.json()).json()["code"] == "idempotency_conflict"
    assert world.client.put(world.url + row["id"] + "/", {**data, "expected_version": 3},
                            format="json").json()["code"] == "revision_immutable"
    assert not world.project.maintenance_policies.exists()
    assert not world.project.baseline_runs.exists()
    assert DatasetReference.objects.filter(public_id=row["id"], kind="revision").count() == 1
    assert client_for(world.owner).get(world.url + "current/").json() == first.json()
    assert world.client.get(world.url).json()["items"] == [first.json()]

    child = draft(world, {**world.doc, "seed": 5}, row["id"])
    delta = world.client.get(world.url + "diff/", {"from": row["id"], "to": child["id"]}).json()
    assert validate_dto("ConfigDiffResponse", delta).valid
    assert delta["changes"] == [{"op": "replace", "path": "/seed", "before": world.doc["seed"], "after": 5}]
    exported = world.client.get(world.url + row["id"] + "/export/").json()
    assert exported["schema_version"] == 1
    assert set(exported["bindings"].values()) == {None}

    other = world.create("other-self-service@example.com")
    imported = other.client.post(other.url + "import/", {"document": exported, "remap": other.doc["bindings"]}, format="json")
    assert imported.status_code == 201, imported.json()
    assert imported.json()["document"]["bindings"] == other.doc["bindings"]
    for suffix in (row["id"] + "/", row["id"] + "/export/", row["id"] + "/baseline/"):
        assert other.client.get(world.url + suffix).status_code == 404
        assert other.client.get(other.url + suffix).status_code == 404
    assert other.client.get(other.url + "diff/", {"from": row["id"], "to": child["id"]}).status_code == 404
    assert other.client.post(other.url + row["id"] + "/publish/", {"expected_version": 1}, format="json",
                             HTTP_IDEMPOTENCY_KEY="foreign").status_code == 404
    assert other.client.post(other.url + "import/", {"document": exported, "remap": world.doc["bindings"]},
                             format="json").status_code == 404


@pytest.mark.django_db
def test_baseline_fake_scoring_and_replay_binding_require_current_champion(world, monkeypatch):
    row = publish(world, draft(world)).json()
    url = world.url + row["id"] + "/baseline/"
    requested = world.client.post(url, {}, format="json")
    assert requested.status_code == 202, requested.json()
    job_id = requested.json()["id"]
    session = ScoringSession.objects.get(subject_id=job_id)
    session.batch_size = 1
    session.save(update_fields=["batch_size"])

    def score(scoring, items):
        assert scoring.version == world.version
        return {key: {"ok": True, "prediction": "pos" if features["x"] else "neg", "confidence": 90,
                      "positive_class_probability": 0.9 if features["x"] else 0.1,
                      "decision_threshold": 0.5, "calibration_version": "v1-example",
                      "class_mapping": {"0": "neg", "1": "pos"}} for key, features in items}

    monkeypatch.setattr(service, "score_batch", score)
    assert service.run(session.public_id) == "done"
    tasks.finalize_baseline(job_id)
    tasks.finalize_baseline(job_id)
    ready = world.client.get(url).json()
    assert ready["state"] == "ready"
    assert ready["provenance"] == "user_chosen"
    assert ready["result"]["threshold"] == 0.5
    assert ready["result"]["reference_errors"] == {"errors": 0, "rows": 2}
    assert ready["result"]["calibration_source"]["version_id"] == str(world.version.public_id)
    assert world.project.dataset_snapshots.count() == 2

    scenario_path = "examples/v1/valid/scenario.bank-marketing-hgb.json"
    scenario = json.loads((SCHEMA_DIR.parents[1] / scenario_path).read_text())
    scenario["bindings"].update(policy_revision_id=row["id"], dataset_id=world.doc["bindings"]["dataset_id"],
                                champion_version_id=str(world.version.public_id))
    capacity = {"train": 6, "gate": 6, "verify": 12}
    session_id = uuid4()
    first = execution.materialize(world.project, row["id"], session_id, scenario, pool_capacity=capacity)
    assert DatasetReference.objects.filter(public_id=session_id, kind="session").count() == 1
    assert first[1].seed == world.doc["seed"]
    assert execution.materialize(world.project, row["id"], session_id, scenario, pool_capacity=capacity) == first
    next_policy, next_budget = execution.materialize(world.project, row["id"], uuid4(), scenario, pool_capacity=capacity)
    assert first[0].pk != next_policy.pk and first[1].pk != next_budget.pk
    assert not world.project.maintenance_policies.filter(is_active=True).exists()
    assert not world.project.maintenance_runs.exists()

    original = world.project.active_deployment
    champion(world.project, "replacement", world.store)
    _sync_ct_champion(world.project)
    assert world.client.get(url).json()["state"] == "stale"
    world.project.active_deployment = original
    world.project.save(update_fields=["active_deployment"])
    _sync_ct_champion(world.project)
    assert world.client.get(url).json()["state"] == "stale"
    with pytest.raises(execution.RevisionError, match="baseline_computed"):
        execution.materialize(world.project, row["id"], uuid4(), scenario, pool_capacity=capacity)
    assert baseline.begin(world.project, ConfigRevision.objects.get(public_id=row["id"])).state == "computing"


@pytest.mark.django_db(transaction=True)
def test_concurrent_publish_and_read_on_separate_connections(world):
    if connection.vendor != "postgresql":
        pytest.skip("Requires PostgreSQL Project row locking")
    row = draft(world)
    start = Barrier(2)

    def publish_on_replica(key):
        close_old_connections()
        try:
            replica = SimpleNamespace(client=client_for(world.owner), url=world.url)
            start.wait(timeout=5)
            response = publish(replica, row, key)
            return response.status_code, response.json()
        finally:
            connections.close_all()

    with ThreadPoolExecutor(max_workers=2) as workers:
        results = list(workers.map(publish_on_replica, ("one", "two")))
        expected = next(data for status, data in results if status == 200)
        assert [data["code"] for status, data in results if status == 409] == ["version_conflict"]

        def read_on_replica(_):
            try:
                return client_for(world.owner).get(world.url + "current/").json()
            finally:
                connections.close_all()

        assert list(workers.map(read_on_replica, range(2))) == [expected, expected]

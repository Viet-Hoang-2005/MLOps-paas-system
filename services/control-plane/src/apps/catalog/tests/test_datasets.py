import hashlib
import io
import json
import uuid
from datetime import timedelta
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.core.management import CommandError, call_command
from django.utils import timezone
from rest_framework.exceptions import NotFound
from rest_framework.test import APIClient

from apps.catalog.datasets.service import reference_snapshot
from apps.catalog.models import Dataset, DatasetReference, ModelProject
from apps.catalog.projects.deletion import finalize_project_deletion
from apps.catalog.tests.test_dataset_validation import CSV, mapping, schema
from apps.ctconfig.snapshots import get_snapshot, iter_rows
from apps.registry.models import ModelArtifact, ModelVersion
from common.contracts.validator import validate_dto
from ct_statistics import canonical_json
from infrastructure.storage.paths import project_prefix

pytestmark = pytest.mark.django_db


@pytest.fixture
def storage(monkeypatch):
    objects = {}
    store = Mock(bucket="test", objects=objects)
    store.presigned_get.return_value = "https://test/download"
    store.presigned_put.side_effect = lambda uri, **kwargs: "https://test/" + uri.removeprefix("s3://test/")
    store.head.side_effect = lambda uri: SimpleNamespace(size_bytes=len(objects[uri]), etag="etag")
    store.copy.side_effect = lambda uri, key, **kwargs: objects.update({"s3://test/" + key: objects[uri]})
    store.compute_sha256.side_effect = lambda uri, **kwargs: hashlib.sha256(objects[uri]).hexdigest()
    store.open_stream.side_effect = lambda uri: (BytesIO(objects[uri]), len(objects[uri]), "text/csv")
    store.read.side_effect = lambda uri, **kwargs: objects[uri]
    store.upload_fileobj.side_effect = lambda stream, key, **kwargs: objects.update({"s3://test/" + key: stream.read()})
    store.delete.side_effect = lambda uri: objects.pop(uri, None)
    store.delete_prefix.side_effect = lambda prefix: [
        objects.pop(k) for k in list(objects) if k.startswith("s3://test/" + prefix)]
    monkeypatch.setattr("apps.catalog.datasets.service.S3Storage", lambda: store)
    return store


class Account:
    def __init__(self, store):
        self.store = store
        self.user = get_user_model().objects.create_user(f"{uuid.uuid4()}@example.com")
        self.user.user_permissions.add(Permission.objects.get(codename="add_dataset", content_type__app_label="catalog"))
        self.project = ModelProject.objects.create(owner=self.user, name="example")
        self.version = ModelVersion.objects.create(project=self.project, version="1")
        self.prefix = project_prefix(self.user.tenant_id, self.project.public_id)
        uri = "s3://test/" + self.prefix + "/input_schema.json"
        ModelArtifact.objects.create(version=self.version, kind="input_schema", uri=uri, name="schema.json")
        store.objects[uri] = json.dumps(schema(mapping())).encode()
        self.url = f"/api/projects/{self.project.public_id}/datasets/"
        self.client = APIClient()
        self.client.force_authenticate(self.user)

    def write(self, path, data, key=None, method="post"):
        r = getattr(self.client, method)(self.url + path, data, format="json", HTTP_IDEMPOTENCY_KEY=key or str(uuid.uuid4()))
        assert validate_dto("ErrorResponse" if r.status_code >= 400 else "DatasetView", r.json()).valid
        return r

    def create(self, raw=CSV, key=None, extra=""):
        return self.write(f"uploads/?version_id={self.version.public_id}{extra}",
                          {"file_name": "data.csv", "size_bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}, key)

    def upload(self, raw=CSV):
        view = self.create(raw).json()
        assert view["state"] == "uploading"
        self.staging = view["upload"]["url"].replace("https://", "s3://")
        self.store.objects[self.staging] = raw
        return view

    def complete(self, view, key=None):
        return self.write(view["id"] + "/complete/", {"sha256": view["sha256"]}, key).json()

    def map(self, view, doc=None, extra="", key=None):
        doc = doc or mapping()
        doc["source"] = {"type": "upload", "upload_session_id": view["id"]}
        return self.write(view["id"] + "/mapping/" + extra, {"expected_version": view["version"], "document": doc},
                          key, method="put")

    def get(self, view):
        data = self.client.get(self.url + view["id"] + "/").json()
        assert validate_dto("DatasetView", data).valid
        return data


@pytest.fixture
def a(storage):
    return Account(storage)


def sealed_bundle(tmp_path, payloads):
    raw = canonical_json({"version": 1, "files": {
        name: {"sha256": hashlib.sha256(content).hexdigest()} for name, content in payloads.items()
    }})
    bundle = tmp_path / hashlib.sha256(raw).hexdigest()
    bundle.mkdir()
    (bundle / "manifest.json").write_bytes(raw)
    for name, content in payloads.items():
        (bundle / name).write_bytes(content)
    return bundle


def import_sealed(a, bundle, **options):
    call_command("import_sealed_snapshot", str(bundle), owner=str(a.user.public_id),
                 project=str(a.project.public_id), version_id=str(a.version.public_id), stdout=io.StringIO(), **options)


def test_sealed_snapshot_imports_each_member_once_and_keeps_it_read_only(a, storage, tmp_path):
    payloads = {"train.csv": CSV, "feature_schema.json": b"{}", "holdout.csv": CSV}
    bundle = sealed_bundle(tmp_path, payloads)
    mappings = tmp_path / "mappings.json"
    mappings.write_text(json.dumps({"train.csv": {"document": mapping()}}), encoding="utf-8")
    import_sealed(a, bundle, mappings=str(mappings))
    import_sealed(a, bundle, mappings=str(mappings))
    assert a.project.datasets.count() == 3
    for row in a.project.datasets.all():
        assert row.provenance == {
            "type": "sealed_snapshot", "source_path": row.file_name, "snapshot_id": bundle.name,
            "sha256": hashlib.sha256(payloads[row.file_name]).hexdigest(),
        }
        assert (bundle / row.file_name).read_bytes() == payloads[row.file_name]
        assert a.get({"id": str(row.public_id)})["read_only"] is True
        assert a.write(f"{row.public_id}/", {}, method="delete").status_code == 409
    train = a.project.datasets.get(file_name="train.csv")
    assert train.state == "ready" and train.rows == 2
    assert a.project.datasets.get(file_name="feature_schema.json").state == "imported"
    assert a.map({"id": str(train.public_id), "version": train.version}).status_code == 409
    other = Account(storage)
    assert other.client.get(a.url + f"{train.public_id}/").status_code == 404


def test_sealed_snapshot_rejects_tampering_before_copying_any_members(a, storage, tmp_path):
    bundle = sealed_bundle(tmp_path, {"train.csv": CSV, "holdout.csv": CSV})
    (bundle / "train.csv").write_bytes(CSV + b"tamper")
    with pytest.raises(CommandError, match="checksum"):
        import_sealed(a, bundle)
    assert not a.project.datasets.exists()
    storage.upload_fileobj.assert_not_called()


def test_list_and_schema_require_the_entitled_project_owner(a, storage):
    uploaded = a.upload()
    page = a.client.get(a.url).json()
    assert page["next_cursor"] is None
    assert [row["id"] for row in page["items"]] == [uploaded["id"]]
    assert page["items"][0]["upload"] is None
    assert page["items"][0]["referenced_by"] == 0
    schema_url = f"{a.url}schema/{a.version.public_id}/"
    assert a.client.get(schema_url).json()["properties"] == schema(mapping())["properties"]
    other = Account(storage)
    assert other.client.get(a.url).status_code == 404
    assert other.client.get(schema_url).status_code == 404
    a.user.user_permissions.clear()
    a.user.refresh_from_db()
    a.client.force_authenticate(get_user_model().objects.get(pk=a.user.pk))
    assert a.client.get(a.url).status_code == 403


def test_schema_rejects_malformed_version_feature_order(a, storage):
    invalid = schema(mapping())
    invalid["x-feature-order"] = "age"
    storage.objects[f"s3://test/{a.prefix}/input_schema.json"] = json.dumps(invalid).encode()
    response = a.client.get(f"{a.url}schema/{a.version.public_id}/")
    assert response.status_code == 400
    assert response.json()["code"] == "validation_failed"


def test_freeze_and_retry(a, storage, django_capture_on_commit_callbacks):
    first = a.create(key="create").json()
    assert first["id"] == a.create(key="create").json()["id"]
    assert a.create(CSV + b"x", key="create").status_code == 409
    source = first["upload"]["url"].replace("https://", "s3://")
    storage.objects[source] = CSV
    view = a.complete(first, "verify")
    assert view["state"] == "validating" and not view["upload"]
    storage.objects[source] = b"overwritten"
    assert a.complete(first, "verify")["version"] == view["version"]
    with django_capture_on_commit_callbacks(execute=True):
        assert a.map(view, key="map").status_code == 200
    ready = a.get(view)
    assert ready["state"] == "ready" and ready["snapshot_digest"]
    assert ready["rows"] == 2 and ready["positive_rows"] == 1
    row = Dataset.objects.get(public_id=ready["id"])
    assert row.labels_key.startswith(a.prefix + "/datasets/" + ready["id"] + "/private/")
    artifact = storage.objects["s3://test/" + row.labels_key]
    assert artifact == b"sample_id,label,label_time\na,1,1970-01-01T00:00:01Z\nb,0,1970-01-01T00:00:02Z\n"
    assert row.labels_sha256 == hashlib.sha256(artifact).hexdigest()
    assert "labels_key" not in ready and "labels_sha256" not in ready
    snapshot = get_snapshot(a.project, ready["id"])
    assert snapshot.digest == ready["snapshot_digest"] and snapshot.split_counts == {"replay": 2}
    assert list(iter_rows(snapshot, "replay")) == [("a", {"x": 1}, 1), ("b", {"x": 2}, 0)]
    with pytest.raises(NotFound):
        get_snapshot(Account(storage).project, ready["id"])
    assert ready["download_url"] == storage.presigned_get.return_value
    assert a.map(view, key="map").json() == {k: v for k, v in ready.items() if k != "download_url"}
    storage.upload_fileobj.assert_called_once()
    assert a.map(view).status_code == 409
    assert storage.copy.call_count == 1
    assert storage.copy.call_args.kwargs["expected_etag"] == "etag"
    with django_capture_on_commit_callbacks(execute=True):
        new = a.map(ready).json()
    assert new["id"] != ready["id"] and a.get(new)["state"] == "ready"
    assert a.get(ready) == ready


@pytest.mark.parametrize(("raw", "code"), [(b"x", "size_mismatch"), (b"x" * len(CSV), "checksum_mismatch")])
def test_verification_failure_and_fresh_retry(a, raw, code):
    view = a.upload()
    a.store.objects[a.staging] = raw
    failed = a.complete(view)
    assert failed["state"] == "failed" and failed["error_summary"][0]["code"] == code
    assert a.map(failed).status_code == 409
    assert a.complete(a.upload())["state"] == "validating"


def test_failed_rows_remap_and_pagination(a, django_capture_on_commit_callbacks):
    raw = CSV + b"b,1,0,1,yes\n" * 210
    view = a.complete(a.upload(raw))
    with django_capture_on_commit_callbacks(execute=True):
        a.map(view)
    failed = a.get(view)
    assert failed["state"] == "failed" and failed["error_summary"][0]["count"] == 210
    url = a.url + view["id"] + "/errors/"
    page = a.client.get(url).json()
    assert validate_dto("DatasetRowErrorList", page).valid
    assert len(page["items"]) == 200 and len(a.client.get(url + "?cursor=" + page["next_cursor"]).json()["items"]) == 10
    doc = mapping()
    doc["columns"]["sample_id"] = {"mode": "row_number"}
    with django_capture_on_commit_callbacks(execute=True):
        a.map(failed, doc)
    assert a.get(view)["state"] == "ready"


def test_cross_account_and_plan(a, storage, settings):
    b = Account(storage)
    first = a.upload()
    second = b.upload()
    assert a.staging != b.staging
    url = a.url + first["id"] + "/"
    for path in [url, url + "errors/", b.url + first["id"] + "/"]:
        assert b.client.get(path).status_code == 404
    assert b.client.delete(url, HTTP_IDEMPOTENCY_KEY="del").status_code == 404
    assert b.complete(first)["code"] == "not_found"
    assert a.map(a.complete(first), extra="?labels_id=" + second["id"]).status_code == 404
    settings.DATASET_QUOTA_BYTES = len(CSV)
    assert a.create().json()["code"] == "quota_exceeded"
    b.user.user_permissions.clear()
    assert b.create().json()["code"] == "feature_blocked"


def test_owned_version_artifact_as_source(a, storage, django_capture_on_commit_callbacks):
    uri = "s3://test/" + a.prefix + "/reference.csv"
    storage.objects[uri] = CSV
    artifact = ModelArtifact.objects.create(version=a.version, kind="reference_data", uri=uri, name="reference.csv")
    view = a.create().json()
    document = mapping()
    document["source"] = {"type": "artifact", "artifact_id": str(uuid.uuid4())}
    path = view["id"] + "/mapping/"
    data = {"expected_version": view["version"], "document": document}
    assert a.write(path, data, method="put").status_code == 404
    document["source"]["artifact_id"] = str(artifact.public_id)
    with django_capture_on_commit_callbacks(execute=True):
        assert a.write(path, data, method="put").status_code == 200
    assert a.get(view)["state"] == "ready"


def test_task_rechecks_plan_and_owner(a):
    from apps.catalog.datasets.tasks import validate_dataset
    view = a.complete(a.upload())
    state = a.map(view).json()
    validate_dataset(view["id"], str(uuid.uuid4()), state["version"])
    assert a.get(view)["state"] == "validating"
    a.user.user_permissions.clear()
    validate_dataset(view["id"], str(a.user.public_id), state["version"])
    assert Dataset.objects.get().state == "failed"
    a.store.open_stream.assert_not_called()


def test_expiry_references_and_retry_cleanup(a, storage, settings, django_capture_on_commit_callbacks):
    from apps.catalog.datasets.tasks import reconcile_datasets
    from apps.catalog.models import DatasetStagingCleanup
    view = a.upload()
    Dataset.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
    assert a.get(view)["state"] == "expired"
    reconcile_datasets()
    assert not Dataset.objects.exists()
    settings.DATASET_QUOTA_BYTES = len(CSV)
    assert a.create().json()["code"] == "quota_exceeded"
    DatasetStagingCleanup.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
    reconcile_datasets()
    with django_capture_on_commit_callbacks(execute=True):
        view = a.complete(a.upload())
        a.map(view)
    row = Dataset.objects.get()
    revision_id = uuid.uuid4()
    assert reference_snapshot(a.project, row.public_id, kind="revision", public_id=revision_id) == row
    ref = DatasetReference.objects.get(public_id=revision_id)
    assert a.get(view)["referenced_by"] == 1
    url = a.url + view["id"] + "/"
    assert a.client.delete(url, HTTP_IDEMPOTENCY_KEY="blocked").status_code == 409
    ref.delete()
    with django_capture_on_commit_callbacks(execute=False):
        assert a.client.delete(url, HTTP_IDEMPOTENCY_KEY="delete").status_code == 202
    assert a.get(view)["state"] == "deleting"
    delete = storage.delete_prefix.side_effect
    storage.delete_prefix.side_effect = OSError
    reconcile_datasets()
    assert Dataset.objects.exists()
    storage.delete_prefix.side_effect = delete
    reconcile_datasets()
    assert not Dataset.objects.exists()


def test_project_deletion_with_labels(a, storage, monkeypatch, django_capture_on_commit_callbacks):
    labels = a.complete(a.upload(b"id,y,arrival\na,yes,1\nb,no,2\n"))
    view = a.complete(a.upload(b"id,x,t\na,1,0\nb,2,1\n"))
    staging = a.staging
    with django_capture_on_commit_callbacks(execute=True):
        a.map(view, extra="?labels_id=" + labels["id"])
    assert a.get(view)["state"] == "ready" and a.get(labels)["referenced_by"] == 1
    monkeypatch.setattr("infrastructure.redis.redis_client", Mock())
    monkeypatch.setattr("apps.catalog.projects.deletion.invalidate_model_server_cache", Mock())
    a.project.deletion_state = "deleting"
    a.project.is_active = False
    a.project.save()
    finalize_project_deletion(a.project, storage=storage)
    assert not storage.objects and not Dataset.objects.exists()
    # The last signed PUT can still arrive after Project cleanup has run.
    from apps.catalog.datasets.tasks import reconcile_datasets
    from apps.catalog.models import DatasetStagingCleanup

    storage.objects[staging] = b"late put"
    DatasetStagingCleanup.objects.update(expires_at=timezone.now() - timedelta(seconds=1))
    reconcile_datasets()
    assert not storage.objects and not DatasetStagingCleanup.objects.exists()

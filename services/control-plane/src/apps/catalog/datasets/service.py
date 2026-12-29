import hashlib
import json
import math
from contextlib import ExitStack, contextmanager
from datetime import timedelta

from botocore.exceptions import ClientError
from django.conf import settings
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from apps.catalog.models import Dataset, DatasetReference, DatasetStagingCleanup
from apps.catalog.preview.storage import presign_upload
from common.display_names import (
    coerce_initial_display_name,
    effective_display_name,
    is_default_display_name,
)
from ct_statistics import canonical_json
from infrastructure.storage import S3Storage
from infrastructure.storage.paths import dataset_prefix, project_prefix

UPLOAD_TTL = 900


class DatasetError(Exception):
    def __init__(self, status, code, message, errors=()):
        self.status = status
        self.body = {"code": code, "message": message, "errors": list(errors)[:100]}
        super().__init__(message)


def enabled(owner):
    return owner.is_active and owner.has_perm("catalog.add_dataset")


def prefix(dataset):
    return dataset_prefix(dataset.project.owner.tenant_id, dataset.project.public_id, dataset.public_id)


def uri(storage, dataset, name="input.csv"):
    return f"s3://{storage.bucket}/{prefix(dataset)}{name}"


@contextmanager
def open_inputs(storage, dataset):
    with ExitStack() as streams:
        def open_input(row):
            stream, _, _ = storage.open_stream(uri(storage, row))
            streams.callback(stream.close)
            return stream

        yield open_input(dataset), open_input(dataset.labels) if dataset.labels else None


def available_bytes(owner):
    used = Dataset.objects.filter(project__owner=owner).aggregate(total=Sum("size_bytes", default=0))["total"]
    pending_uploads = DatasetStagingCleanup.objects.filter(owner_id=owner.public_id, dataset=None)
    orphaned = pending_uploads.aggregate(total=Sum("size_bytes", default=0))["total"]
    return settings.DATASET_QUOTA_BYTES - used - orphaned


def reserve(owner, size_bytes):
    # One account may upload concurrently to several projects.
    type(owner).objects.select_for_update(no_key=True).get(pk=owner.pk)
    if size_bytes > available_bytes(owner):
        raise DatasetError(409, "quota_exceeded", "Delete unused datasets before uploading more bytes.")


def new_upload(project, version, data):
    reserve(project.owner, data["size_bytes"])
    dataset = Dataset.objects.create(
        project=project, version_id=version.public_id, expires_at=timezone.now() + timedelta(seconds=UPLOAD_TTL),
        **data,
    )
    DatasetStagingCleanup.objects.create(
        dataset=dataset, owner_id=project.owner.public_id, size_bytes=dataset.size_bytes,
        key=prefix(dataset) + "staging.csv", expires_at=dataset.expires_at + timedelta(minutes=15),
    )
    return dataset


def read_version_schema(storage, project, version):
    artifact = version.artifacts.filter(kind="input_schema").order_by("-pk").first()
    boundary = f"s3://{storage.bucket}/{project_prefix(project.owner.tenant_id, project.public_id)}/"
    if artifact is None or not artifact.uri.startswith(boundary):
        return None
    schema = json.loads(storage.read(artifact.uri))
    if not isinstance(schema, dict):
        raise ValueError("Expected a JSON object.")
    return schema


def view(dataset, *, include_upload=True, reference_count=None):
    state = dataset.state
    upload = None
    if state == "uploading":
        remaining = math.floor((dataset.expires_at - timezone.now()).total_seconds())
        if remaining <= 0:
            state = "expired"
        elif include_upload:
            storage = S3Storage()
            url = presign_upload(
                storage, uri(storage, dataset, "staging.csv"), expires_in=remaining, size_bytes=dataset.size_bytes
            )
            upload = {"method": "PUT", "url": url, "expires_at": dataset.expires_at}
    return {
        "id": dataset.public_id, "project_id": dataset.project.public_id,
        "display_name": effective_display_name(dataset.display_name, dataset.public_id, "dataset"),
        "is_default_name": is_default_display_name(dataset.display_name),
        "version": dataset.version,
        **({"read_only": True} if dataset.provenance.get("type") == "sealed_snapshot" else {}),
        "state": state, "title": dataset.document.get("title", dataset.file_name), "file_name": dataset.file_name,
        "size_bytes": dataset.size_bytes, "sha256": dataset.sha256, "rows": dataset.rows,
        "positive_rows": dataset.positive_rows, "snapshot_digest": dataset.snapshot_digest or None,
        "error_summary": dataset.error_summary, "upload": upload, "expires_at": dataset.expires_at,
        "referenced_by": dataset.referenced_by if reference_count is None else reference_count,
        "created_at": dataset.created_at,
    }


def fail(dataset, code, hint):
    dataset.state = "failed"
    dataset.error_summary = [{"code": code, "count": 1, "hint": hint}]
    dataset.save(update_fields=["state", "error_summary", "updated_at"])
    return dataset


def freeze(dataset, digest, *, source_uri=None):
    if dataset.state != "uploading" or dataset.expires_at <= timezone.now():
        raise DatasetError(409, "version_conflict", "Start a fresh upload session.")
    storage = S3Storage()
    source = source_uri or uri(storage, dataset, "staging.csv")
    target = uri(storage, dataset)
    try:
        head = storage.head(source)
        if head.size_bytes != dataset.size_bytes:
            return fail(dataset, "size_mismatch", "Upload a new file with the declared byte length.")
        if digest != dataset.sha256:
            return fail(dataset, "checksum_mismatch", "Create an upload with the SHA-256 of the selected file.")
        storage.copy(source, prefix(dataset) + "input.csv", checksum=digest, content_type="text/csv",
                     size_bytes=dataset.size_bytes, expected_etag=head.etag)
        if storage.compute_sha256(target) != digest:
            storage.delete(target)
            return fail(dataset, "checksum_mismatch", "Create an upload with the SHA-256 of the selected file.")
    except ClientError as error:
        code = error.response["Error"]["Code"]
        if code in {"404", "NoSuchKey", "NotFound", "PreconditionFailed", "412"}:
            raise DatasetError(409, "version_conflict", "Finish the upload before completing the session.") from error
        raise
    dataset.verified = True
    dataset.state = "validating"
    dataset.version += 1
    dataset.save(update_fields=["verified", "state", "version", "updated_at"])
    return dataset


def save_mapping(dataset, data, labels):
    doc = data["document"]
    source = doc["source"]
    if dataset.version != data["expected_version"]:
        raise DatasetError(409, "version_conflict", "Reload the dataset before changing its mapping.")
    if dataset.size_bytes > doc["limits"]["max_bytes"]:
        raise DatasetError(400, "validation_failed", "The file exceeds the mapping byte limit.")
    own_artifact = source["type"] == "artifact" and dataset.document.get("source") == source
    if source["type"] == "artifact" and dataset.state == "uploading":
        version = dataset.project.versions.filter(public_id=dataset.version_id, deletion_requested=False).first()
        artifact = version and version.artifacts.filter(public_id=source["artifact_id"], kind="reference_data").first()
        boundary = project_prefix(dataset.project.owner.tenant_id, dataset.project.public_id)
        storage = S3Storage()
        if not artifact or not artifact.uri.startswith(f"s3://{storage.bucket}/{boundary}/"):
            raise DatasetError(404, "not_found", "Dataset artifact was not found.")
        dataset = freeze(dataset, dataset.sha256, source_uri=artifact.uri)
        if not dataset.verified:
            return dataset
        own_artifact = True
    if not dataset.verified or dataset.state not in {"validating", "failed", "ready"}:
        raise DatasetError(409, "version_conflict", "Reload the dataset before changing its mapping.")
    own_upload = source["type"] == "upload" and source["upload_session_id"] == str(dataset.public_id)
    own_snapshot = source["type"] == "sealed_snapshot" and source["snapshot_id"] == dataset.snapshot_digest
    if not (own_upload or own_snapshot or own_artifact):
        raise DatasetError(404, "not_found", "Dataset source was not found.")
    if dataset.state == "ready":
        reserve(dataset.project.owner, dataset.size_bytes)
        storage = S3Storage()
        original = dataset
        dataset = Dataset.objects.create(
            project=original.project, version_id=original.version_id, file_name=original.file_name,
            display_name=original.display_name,
            size_bytes=original.size_bytes, sha256=original.sha256, verified=True, version=original.version,
        )
        storage.copy(uri(storage, original), prefix(dataset) + "input.csv", checksum=dataset.sha256,
                     content_type="text/csv", size_bytes=dataset.size_bytes)
    dataset.document = doc if source["type"] == "artifact" else {
        **doc, "source": {"type": "upload", "upload_session_id": str(dataset.public_id)}
    }
    update_fields = [
        "document", "labels", "state", "validation_started_at", "expires_at",
        "rows", "positive_rows", "errors", "error_summary", "version", "updated_at",
    ]
    if not dataset.display_name:
        initial_name = coerce_initial_display_name(doc.get("title") if isinstance(doc, dict) else "")
        if initial_name:
            dataset.display_name = initial_name
            update_fields.append("display_name")
    dataset.labels = labels
    dataset.state = "validating"
    dataset.validation_started_at = None
    dataset.expires_at = dataset.rows = dataset.positive_rows = None
    dataset.errors = dataset.error_summary = []
    dataset.version += 1
    dataset.save(update_fields=update_fields)
    from apps.catalog.datasets.tasks import validate_dataset

    transaction.on_commit(
        lambda: validate_dataset.delay(str(dataset.public_id), str(dataset.project.owner.public_id), dataset.version),
        robust=True,
    )
    return dataset


def retry_validation(dataset, expected_version):
    if dataset.version != expected_version:
        raise DatasetError(409, "version_conflict", "Reload the dataset before retrying validation.")
    if not dataset.verified or dataset.state != "failed" or not dataset.document:
        raise DatasetError(409, "version_conflict", "Only failed verified datasets with a saved mapping can be retried.")
    dataset.state = "validating"
    dataset.validation_started_at = None
    dataset.errors = dataset.error_summary = []
    dataset.version += 1
    dataset.save(update_fields=["state", "validation_started_at", "errors", "error_summary", "version", "updated_at"])
    from apps.catalog.datasets.tasks import validate_dataset

    transaction.on_commit(
        lambda: validate_dataset.delay(str(dataset.public_id), str(dataset.project.owner.public_id), dataset.version),
        robust=True,
    )
    return dataset


@transaction.atomic
def reference_snapshot(project, dataset_id, *, kind, public_id):
    project = type(project).objects.select_for_update(no_key=True).get(pk=project.pk)
    dataset = Dataset.objects.filter(project=project, public_id=dataset_id, state="ready").first()
    if not (project.is_active and enabled(project.owner) and dataset):
        raise DatasetError(404, "not_found", "Ready dataset was not found.")
    DatasetReference.objects.get_or_create(dataset=dataset, kind=kind, public_id=public_id)
    return dataset


def digest_snapshot(dataset, sets):
    document = {key: value for key, value in dataset.document.items() if key != "source"}
    return hashlib.sha256(canonical_json([
        document, dataset.sha256, dataset.labels.sha256 if dataset.labels else None,
        str(dataset.version_id), dataset.input_schema, sets, dataset.labels_sha256,
    ])).hexdigest()

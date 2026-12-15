import csv
import hashlib
import json
import logging
from datetime import timedelta
from io import TextIOWrapper
from tempfile import TemporaryFile

from botocore.exceptions import BotoCoreError, ClientError
from celery import shared_task
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from apps.catalog.datasets import service
from apps.catalog.datasets.validation import Result, validate_csv
from apps.catalog.models import Dataset, DatasetStagingCleanup, ModelProject
from infrastructure.storage.paths import project_prefix

logger = logging.getLogger(__name__)
STORAGE_ERRORS = (BotoCoreError, ClientError, OSError)
VALIDATION_LIMIT_SECONDS = 1800


def permitted(dataset):
    return service.enabled(dataset.project.owner) and service.available_bytes(dataset.project.owner) >= 0


def validate_snapshot(dataset, storage, labels_file):
    project = dataset.project
    version = project.versions.filter(public_id=dataset.version_id, deletion_requested=False).first()
    result = Result()
    if version is None:
        return result.error("missing_version", "Choose an available Version and start a new upload.")
    artifact = version.artifacts.filter(kind="input_schema").order_by("-pk").first()
    boundary = f"s3://{storage.bucket}/{project_prefix(project.owner.tenant_id, project.public_id)}/"
    if artifact is None or not artifact.uri.startswith(boundary):
        return result.error("missing_schema", "Register the Version with a raw input schema.")
    try:
        schema = json.loads(storage.read(artifact.uri))
    except ValueError:
        return result.error("schema_mismatch", "Register a valid JSON input schema with the Version.")
    if not isinstance(schema, dict):
        return result.error("schema_mismatch", "Register a JSON object input schema with the Version.")
    labels = dataset.labels
    if labels and (labels.project_id != project.pk or not labels.verified):
        return result.error("missing_labels", "Select verified labels uploaded to this Project.")
    output = TextIOWrapper(labels_file, encoding="utf-8", newline="")
    try:
        writer = csv.writer(output, lineterminator="\n")
        writer.writerow(("sample_id", "label", "label_time"))
        with service.open_inputs(storage, dataset) as (features, labels):
            return validate_csv(features, dataset.document, schema, labels, on_label=writer.writerow)
    finally:
        output.detach()


@shared_task(acks_late=True, time_limit=VALIDATION_LIMIT_SECONDS)
def validate_dataset(dataset_id, owner_id, version):
    started = timezone.now()
    cutoff = started - timedelta(seconds=VALIDATION_LIMIT_SECONDS)
    query = Dataset.objects.filter(
        public_id=dataset_id, project__owner__public_id=owner_id, project__is_active=True,
        state="validating", version=version,
    ).exclude(document={})
    dataset = query.select_related("project__owner", "labels").first()
    if not dataset:
        return
    if not Dataset.objects.filter(pk=dataset.pk, state="validating", version=version).filter(
        Q(validation_started_at=None) | Q(validation_started_at__lt=cutoff)
    ).update(
        validation_started_at=started
    ):
        return
    query = query.filter(validation_started_at=started)
    try:
        with TemporaryFile() as labels_file:
            storage = service.S3Storage()
            result = (
                validate_snapshot(dataset, storage, labels_file) if permitted(dataset) else
                Result().error("feature_blocked", "Dataset access or quota is unavailable for this account.")
            )
            finish_validation(query, dataset.project_id, result, storage, labels_file)
    except STORAGE_ERRORS:
        # A reconciliation pass can retry after object storage recovers.
        query.update(validation_started_at=None, updated_at=timezone.now())
        logger.warning("Dataset validation storage unavailable for %s", dataset_id)


@transaction.atomic
def finish_validation(query, project_id, result, storage, labels_file):
    project = ModelProject.objects.select_for_update(no_key=True).filter(pk=project_id, is_active=True).first()
    dataset = query.select_related("project__owner", "labels").first() if project else None
    if dataset is None:
        return
    if not permitted(dataset):
        result = Result().error("feature_blocked", "Dataset access or quota is unavailable for this account.")
    if not result.errors and not project.versions.filter(public_id=dataset.version_id, deletion_requested=False).exists():
        result.error("missing_version", "Choose an available Version and start a new upload.")
    dataset.rows, dataset.positive_rows = result.rows, result.positive_rows
    dataset.errors, dataset.error_summary = result.errors, result.summary
    dataset.sets = result.sets
    dataset.state = "failed" if result.errors else "ready"
    dataset.validation_started_at = None
    if dataset.state == "ready":
        size = labels_file.tell()
        labels_file.seek(0)
        dataset.labels_sha256 = hashlib.file_digest(labels_file, "sha256").hexdigest()
        dataset.labels_key = service.prefix(dataset) + f"private/labels-{dataset.labels_sha256}.csv"
        labels_file.seek(0)
        storage.upload_fileobj(
            labels_file, dataset.labels_key, content_type="text/csv", checksum=dataset.labels_sha256,
            size_bytes=size, create_only=True,
        )
        dataset.input_schema = result.input_schema
        dataset.snapshot_digest = service.digest_snapshot(dataset, result.sets)
    dataset.version += 1
    dataset.save()


@shared_task
def reconcile_datasets():
    now = timezone.now()
    abandoned = Q(state="uploading") | Q(state="validating", document={})
    cleanup = Q(state="deleting") | (abandoned & Q(expires_at__lte=now))
    storage = service.S3Storage()
    for dataset_id, project_id in Dataset.objects.filter(cleanup).values_list("pk", "project_id").iterator():
        try:
            with transaction.atomic():
                project = ModelProject.objects.select_for_update(no_key=True).filter(pk=project_id, is_active=True).first()
                if not project:
                    continue
                dataset = project.datasets.filter(cleanup, pk=dataset_id).first()
                if not dataset or dataset.referenced_by:
                    continue
                storage.delete_prefix(service.prefix(dataset))
                dataset.delete()
        except (*STORAGE_ERRORS, RuntimeError):
            logger.warning("Dataset cleanup storage unavailable for dataset row %s", dataset_id)
    for receipt in DatasetStagingCleanup.objects.filter(expires_at__lte=now).iterator():
        try:
            storage.delete(f"s3://{storage.bucket}/{receipt.key}")
            receipt.delete()
        except STORAGE_ERRORS:
            logger.warning("Staging cleanup storage unavailable for receipt %s", receipt.pk)
    stale = now - timedelta(minutes=5)
    expired_claim = now - timedelta(seconds=VALIDATION_LIMIT_SECONDS)
    pending = Dataset.objects.filter(
        Q(validation_started_at=None) | Q(validation_started_at__lt=expired_claim),
        state="validating", project__is_active=True, updated_at__lt=stale,
    ).exclude(document={})
    for dataset_id, owner_id, version in pending.values_list(
        "public_id", "project__owner__public_id", "version"
    ).iterator():
        if pending.filter(public_id=dataset_id, version=version).update(updated_at=now):
            validate_dataset.delay(str(dataset_id), str(owner_id), version)

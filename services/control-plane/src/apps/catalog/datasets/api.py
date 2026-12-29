import hashlib
from dataclasses import asdict
from uuid import UUID

from botocore.exceptions import BotoCoreError, ClientError
from django.db import transaction
from django.db.models import Count
from rest_framework.exceptions import ParseError, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.catalog.datasets import service
from apps.catalog.models import DatasetReceipt, ModelProject
from apps.ct.api import idempotency_key
from common.contracts.validator import validate, validate_dto
from common.display_names import (
    DisplayNameMetadataSerializer,
    filter_by_display_name_or_id,
    order_by_display_name,
)
from ct_statistics import canonical_json


def check(result):
    if result.errors:
        raise service.DatasetError(400, "validation_failed", "Check the dataset request.", map(asdict, result.errors))


def uuid_param(value):
    try:
        return UUID(value)
    except (ValueError, AttributeError) as error:
        raise service.DatasetError(400, "validation_failed", "Use a UUID for the selected resource.") from error


def find(queryset, **filters):
    item = queryset.filter(**filters).first()
    if item is None:
        raise service.DatasetError(404, "not_found", "Dataset or Project was not found.")
    return item


class DatasetEndpoint(APIView):
    action = None

    def handle_exception(self, exc):
        if isinstance(exc, service.DatasetError):
            return Response(exc.body, status=exc.status)
        if isinstance(exc, (ValidationError, ParseError)):
            error = service.DatasetError(400, "validation_failed", str(exc.detail)[:500])
            return Response(error.body, status=400)
        if isinstance(exc, (BotoCoreError, ClientError, OSError)):
            error = service.DatasetError(503, "validation_failed", "Dataset storage is temporarily unavailable.")
            return Response(error.body, status=503)
        return super().handle_exception(exc)

    def project(self, request, project_id, *, lock=False):
        projects = ModelProject.objects
        if lock:
            projects = projects.select_for_update(no_key=True)
        project = find(projects, public_id=project_id, owner=request.user, is_active=True)
        if not service.enabled(project.owner):
            raise service.DatasetError(403, "feature_blocked", "Dataset uploads are unavailable for this account.")
        return project

    def get(self, request, project_id, dataset_id=None, version_id=None):
        project = self.project(request, project_id)
        if self.action == "list":
            cursor = request.query_params.get("cursor")
            rows = project.datasets.annotate(
                references_count=Count("references", distinct=True), consumers_count=Count("consumers", distinct=True),
            ).order_by("-pk")
            if search := request.query_params.get("search"):
                rows = filter_by_display_name_or_id(rows, search, "dataset")
            ordering = request.query_params.get("ordering")
            if ordering == "display_name":
                rows = order_by_display_name(rows, "dataset", descending=False)
            elif ordering == "-display_name":
                rows = order_by_display_name(rows, "dataset", descending=True)
            elif cursor is not None:
                if not cursor.isascii() or not cursor.isdecimal() or len(cursor) > 18:
                    raise service.DatasetError(400, "validation_failed", "Use the next cursor returned by the server.")
                rows = rows.filter(pk__lt=int(cursor))
            page = list(rows[:101])
            next_cursor = (
                None
                if ordering in {"display_name", "-display_name"}
                else (str(page[99].pk) if len(page) > 100 else None)
            )
            return Response({"items": [service.view(row, include_upload=False,
                                                    reference_count=row.references_count + row.consumers_count)
                                       for row in page[:100]],
                             "next_cursor": next_cursor})
        if self.action == "schema":
            version = find(project.versions, public_id=version_id, deletion_requested=False)
            storage = service.S3Storage()
            try:
                schema = service.read_version_schema(storage, project, version)
            except ValueError:
                raise service.DatasetError(400, "validation_failed", "Register a valid JSON input schema.") from None
            if schema is None:
                raise service.DatasetError(404, "not_found", "Register the Version with a raw input schema.")
            properties = schema.get("properties")
            order = schema.get("x-feature-order", list(properties) if isinstance(properties, dict) else None)
            if (
                schema.get("type") != "object" or not isinstance(properties, dict) or not properties
                or not isinstance(order, list) or not all(isinstance(name, str) for name in order)
                or len(order) != len(properties) or set(order) != properties.keys()
                or not all(isinstance(value, dict) for value in properties.values())
            ):
                raise service.DatasetError(400, "validation_failed", "Register a valid Version feature schema.")
            reference_artifacts = [
                {
                    "id": str(artifact.public_id),
                    "file_name": artifact.uri.rsplit("/", 1)[-1],
                    "size_bytes": artifact.size_bytes,
                    "checksum": artifact.checksum,
                    "download_url": storage.presigned_get(artifact.uri, 900, public=True),
                }
                for artifact in version.artifacts.filter(kind="reference_data").order_by("pk")
            ]
            return Response({
                "properties": properties,
                "x-feature-order": order,
                "reference_artifacts": reference_artifacts,
            })
        if self.action not in {"detail", "errors"}:
            return self.http_method_not_allowed(request)
        dataset = find(project.datasets, public_id=dataset_id)
        if self.action == "detail":
            payload = service.view(dataset)
            if dataset.verified and dataset.state == "ready":
                storage = service.S3Storage()
                payload["download_url"] = storage.presigned_get(
                    service.uri(storage, dataset), 900, public=True
                )
            return Response(payload)
        cursor = request.query_params.get("cursor", "0")
        if not cursor.isascii() or not cursor.isdecimal() or len(cursor) > 7:
            raise service.DatasetError(400, "validation_failed", "Use the next cursor returned by the server.")
        start = int(cursor)
        end = start + 200
        return Response({"items": dataset.errors[start:end], "next_cursor": str(end) if end < len(dataset.errors) else None})

    def post(self, request, project_id, dataset_id=None):
        if self.action not in {"create", "complete", "retry"}:
            return self.http_method_not_allowed(request)
        return self.write(request, project_id, dataset_id)

    def put(self, request, project_id, dataset_id=None):
        if self.action != "mapping":
            return self.http_method_not_allowed(request)
        return self.write(request, project_id, dataset_id)

    def delete(self, request, project_id, dataset_id=None):
        if self.action != "detail":
            return self.http_method_not_allowed(request)
        return self.write(request, project_id, dataset_id)

    @transaction.atomic
    def patch(self, request, project_id, dataset_id=None):
        if self.action != "metadata":
            return self.http_method_not_allowed(request)
        serializer = DisplayNameMetadataSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        project = self.project(request, project_id, lock=True)
        if project.deletion_state != "active":
            raise service.DatasetError(409, "project_deleting", "This project is being deleted and cannot be renamed.")
        dataset = find(project.datasets.select_for_update(), public_id=dataset_id)
        if dataset.provenance.get("type") == "sealed_snapshot":
            raise service.DatasetError(409, "revision_immutable", "This imported snapshot file is read-only.")
        if dataset.state == "deleting":
            raise service.DatasetError(409, "dataset_deleting", "This dataset is being deleted and cannot be renamed.")
        dataset.display_name = serializer.validated_data["display_name"]
        dataset.save(update_fields=["display_name"])
        return Response(service.view(dataset, include_upload=False))

    @transaction.atomic
    def write(self, request, project_id, dataset_id):
        project = self.project(request, project_id, lock=True)
        key = idempotency_key(request)
        action = "delete" if request.method == "DELETE" else self.action
        data = request.data if action != "delete" else {}
        dto = {"create": "DatasetUploadCreateRequest", "complete": "DatasetUploadCompleteRequest",
               "mapping": "DatasetMappingRequest"}.get(action)
        if dto:
            check(validate_dto(dto, data))
        version_id = request.query_params.get("version_id")
        labels_id = request.query_params.get("labels_id")
        fingerprint = hashlib.sha256(
            canonical_json([action, str(dataset_id), version_id, labels_id, data])
        ).hexdigest()
        receipt = DatasetReceipt.objects.filter(project=project, key=key).first()
        status = {"create": 201, "delete": 202}.get(action, 200)
        if receipt:
            if receipt.fingerprint != fingerprint:
                raise service.DatasetError(409, "idempotency_conflict", "Use a fresh key for a different request.")
            if action == "delete" and not project.datasets.filter(public_id=receipt.result_id).exists():
                return Response(status=204)
            return Response(service.view(find(project.datasets, public_id=receipt.result_id)), status=status)

        if action == "create":
            if not data["file_name"].lower().endswith(".csv"):
                raise service.DatasetError(400, "validation_failed", "Upload a CSV file.")
            versions = project.versions.filter(deletion_requested=False)
            if version_id:
                versions = versions.filter(public_id=uuid_param(version_id))
            dataset = service.new_upload(project, find(versions), data)
        else:
            dataset = find(project.datasets, public_id=dataset_id)
            if dataset.provenance.get("type") == "sealed_snapshot":
                raise service.DatasetError(409, "revision_immutable", "This imported snapshot file is read-only.")
            if action == "complete":
                dataset = service.freeze(dataset, data["sha256"])
            elif action == "retry":
                expected = data.get("expected_version") if isinstance(data, dict) else None
                if not isinstance(expected, int) or isinstance(expected, bool) or expected < 1:
                    raise service.DatasetError(400, "validation_failed", "expected_version must be a positive integer.")
                dataset = service.retry_validation(dataset, expected)
            elif action == "mapping":
                check(validate(data["document"]))
                labels = None
                if labels_id:
                    labels = find(project.datasets, public_id=uuid_param(labels_id), verified=True, document={},
                                  state="validating")
                    if labels.pk == dataset.pk:
                        raise service.DatasetError(400, "validation_failed", "Select a separate label file.")
                elif labels_id is None:
                    labels = dataset.labels
                if dataset.consumers.exists():
                    raise service.DatasetError(409, "revision_immutable", "This file is already bound as private labels.")
                dataset = service.save_mapping(dataset, data, labels)
            else:
                if dataset.referenced_by:
                    raise service.DatasetError(409, "revision_immutable", "Remove dataset references before deletion.")
                dataset.state = "deleting"
                dataset.save(update_fields=["state", "updated_at"])
        DatasetReceipt.objects.create(project=project, key=key, fingerprint=fingerprint, result_id=dataset.public_id)
        return Response(service.view(dataset), status=status)

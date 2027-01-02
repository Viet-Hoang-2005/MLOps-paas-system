from base64 import urlsafe_b64decode, urlsafe_b64encode
from binascii import Error as Base64Error
from dataclasses import asdict
from uuid import UUID

from django.core.exceptions import ObjectDoesNotExist
from django.db import transaction
from django.http import Http404
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import NotFound
from rest_framework.parsers import BaseParser, FormParser, MultiPartParser
from rest_framework.response import Response

from apps.ct import recipes
from apps.ct.api import OwnerEndpoint
from apps.ct.bootstrap import active_champion
from apps.ct.labeling import project_lock, receipt
from common.api.exceptions import Conflict
from common.contracts import validator
from common.display_names import (
    DisplayNameMetadataSerializer,
    effective_display_name,
    filter_by_display_name_or_id,
    is_default_display_name,
    order_by_display_name,
)

from . import baseline, bindings, execution, revisions
from .revisions import RevisionError
from .template import B4, TEMPLATE_VERSION, list_templates


class InvalidRequest(RevisionError):
    def __init__(self, issues):
        self.issues = issues
        super().__init__("validation_failed", "Check the configuration fields.", 400)


def json_object(value):
    try:
        return validator.load_json(value)
    except (validator.ContractError, UnicodeError):
        raise InvalidRequest([validator.Issue("invalid_value", "", "Provide a valid JSON object.")]) from None


class ContractJSONParser(BaseParser):
    media_type = "application/json"

    def parse(self, stream, media_type=None, parser_context=None):
        return json_object(stream.read(validator.MAX_JSON_BYTES + 1))


def form_data(data):
    if not hasattr(data, "getlist"):
        return data
    if any(len(data.getlist(key)) != 1 for key in data):
        raise InvalidRequest([validator.Issue("duplicate_item", "", "Each form field must occur once.")])
    payload = data.dict()
    for field in ("document", "remap"):
        if field in payload and isinstance(payload[field], str):
            payload[field] = json_object(payload[field])
    version = payload.get("expected_version")
    if isinstance(version, str) and len(version) <= 10 and version.isascii() and version.isdecimal():
        payload["expected_version"] = int(version)
    if payload.get("base_revision_id") == "":
        payload["base_revision_id"] = None
    return payload


def dto(request, name):
    data = form_data(request.data)
    result = validator.validate_dto(name, data)
    if result.errors:
        raise InvalidRequest(result.errors)
    return data


def render_issues(issues):
    return [asdict(issue) for issue in issues[:100]]


def command(request, project, scope, data, apply, *, required=False):
    header = request.headers.get("Idempotency-Key")
    if header is None and not required:
        return apply()
    key = (header or "").strip()
    if not 0 < len(key) <= 120:
        raise InvalidRequest([validator.Issue("invalid_value", "", "Provide an Idempotency-Key of 1 to 120 characters.")])
    try:
        return receipt(project.pk, f"ctconfig.{scope}", key, data, apply)
    except Conflict:
        raise RevisionError("idempotency_conflict", "This key was already used for a different request.") from None


def revision(project, revision_id):
    try:
        identifier = UUID(str(revision_id))
    except ValueError:
        raise NotFound() from None
    return get_object_or_404(project.config_revisions.select_related("parent", "project"), public_id=identifier)


class ConfigEndpoint(OwnerEndpoint):
    parser_classes = (ContractJSONParser, FormParser, MultiPartParser)

    def project(self, request, project_id, *, lock=False, conflict_on_deleting=False):
        project = super().project(request, project_id)
        if lock:
            try:
                project = project_lock(project.pk)
            except ObjectDoesNotExist:
                raise NotFound() from None
        if project.owner_id != request.user.pk:
            raise NotFound()
        if conflict_on_deleting and project.deletion_state != "active":
            raise Conflict("This project is being deleted and cannot be renamed.")
        if not revisions.enabled(project):
            raise NotFound()
        return project

    def handle_exception(self, exc):
        if isinstance(exc, RevisionError):
            return Response({"code": exc.code, "message": exc.message,
                             "errors": render_issues(getattr(exc, "issues", []))}, status=exc.status)
        if isinstance(exc, (Http404, NotFound)):
            return Response({"code": "not_found", "message": "Resource not found.", "errors": []}, status=404)
        return super().handle_exception(exc)


class LiveStatusEndpoint(ConfigEndpoint):
    def get(self, request, project_id):
        project = self.project(request, project_id)
        return Response(execution.live_status(project))


class LiveActivateEndpoint(ConfigEndpoint):
    def post(self, request, project_id, revision_id):
        project = self.project(request, project_id)
        return Response(execution.activate_live(project, revision_id, request.user))


class LiveDeactivateEndpoint(ConfigEndpoint):
    def post(self, request, project_id):
        project = self.project(request, project_id)
        return Response(execution.deactivate_live(project))


class SetupEndpoint(ConfigEndpoint):
    def get(self, request, project_id):
        project = self.project(request, project_id)
        version_id = request.query_params.get("version_id")
        version = None
        if version_id:
            try:
                version = get_object_or_404(project.versions, public_id=UUID(version_id), deletion_requested=False)
            except ValueError as exc:
                raise RevisionError("validation_failed", "Use a valid Version ID.", 400) from exc
        return Response(bindings.setup_readiness(project, version))


class RecipeEndpoint(ConfigEndpoint):
    def get(self, request, project_id):
        project = self.project(request, project_id)
        enabled = recipes.enabled(project)
        rows = project.training_recipes.order_by("pk") if enabled else []
        if enabled:
            if search := request.query_params.get("search"):
                rows = filter_by_display_name_or_id(rows, search, "recipe")
            ordering = request.query_params.get("ordering")
            if ordering == "display_name":
                rows = order_by_display_name(rows, "recipe", descending=False)
            elif ordering == "-display_name":
                rows = order_by_display_name(rows, "recipe", descending=True)
        return Response({
            "candidate_enabled": enabled,
            "capabilities": recipes.capabilities() if enabled else None,
            "recipes": [self.render(recipe) for recipe in rows] if enabled else [],
        })

    @transaction.atomic
    def post(self, request, project_id):
        project = self.project(request, project_id, lock=True)
        if not recipes.enabled(project):
            raise NotFound()
        if not isinstance(request.data, dict) or not request.data:
            raise RevisionError("validation_failed", "Provide a training recipe document.", 400)
        result = validator.validate(request.data, kind="training.recipe")
        if result.errors:
            raise InvalidRequest(result.errors)
        return Response(self.render(recipes.freeze(project, request.data)), status=201)

    @staticmethod
    def render(recipe):
        return {
            "id": str(recipe.public_id),
            "display_name": effective_display_name(recipe.display_name, recipe.public_id, "recipe"),
            "is_default_name": is_default_display_name(recipe.display_name),
            "document": recipe.document,
            "checksum": recipe.checksum,
        }


class RecipeMetadataEndpoint(ConfigEndpoint):
    @transaction.atomic
    def patch(self, request, project_id, recipe_id):
        serializer = DisplayNameMetadataSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        project = self.project(request, project_id, lock=True, conflict_on_deleting=True)
        if not recipes.enabled(project):
            raise NotFound()
        recipe = get_object_or_404(project.training_recipes.select_for_update(), public_id=recipe_id)
        recipe.display_name = serializer.validated_data["display_name"]
        recipe.save(update_fields=["display_name"])
        return Response(RecipeEndpoint.render(recipe))


class RecipeDetailEndpoint(ConfigEndpoint):
    @transaction.atomic
    def delete(self, request, project_id, recipe_id):
        project = self.project(request, project_id, lock=True)
        if not recipes.enabled(project):
            raise NotFound()
        recipes.delete_recipe(project, recipe_id)
        return Response(status=204)


class RecipeValidateEndpoint(ConfigEndpoint):
    def post(self, request, project_id):
        project = self.project(request, project_id)
        if not recipes.enabled(project):
            raise NotFound()
        if not isinstance(request.data, dict):
            raise RevisionError("validation_failed", "Request body must be a JSON object.", 400)
        document = request.data.get("document", request.data) if "document" in request.data else request.data
        dataset_id = request.data.get("dataset_id")
        if dataset_id:
            try:
                UUID(str(dataset_id))
            except ValueError as exc:
                raise RevisionError("validation_failed", "Use a valid dataset ID.", 400) from exc
        return Response(recipes.validate_recipe(project, document, dataset_id=dataset_id))


class RecipeDryRunEndpoint(ConfigEndpoint):
    def post(self, request, project_id):
        project = self.project(request, project_id)
        if not recipes.enabled(project):
            raise NotFound()
        if not isinstance(request.data, dict):
            raise RevisionError("validation_failed", "Request body must be a JSON object.", 400)
        dataset_id = request.data.get("dataset_id")
        if not dataset_id:
            raise RevisionError("validation_failed", "Select a dataset snapshot for dry-run.", 400)
        try:
            UUID(str(dataset_id))
        except ValueError as exc:
            raise RevisionError("validation_failed", "Use a valid dataset ID.", 400) from exc
        document = request.data.get("document")
        if not isinstance(document, dict) or not document:
            raise RevisionError("validation_failed", "Provide a training recipe document.", 400)
        result = validator.validate(document, kind="training.recipe")
        if result.errors:
            raise InvalidRequest(result.errors)
        return Response(recipes.dry_run(project, document, dataset_id, request.user), status=201)


class TemplateEndpoint(ConfigEndpoint):
    def get(self, request, project_id):
        self.project(request, project_id)
        return Response(B4)


class TemplateListEndpoint(ConfigEndpoint):
    def get(self, request, project_id):
        self.project(request, project_id)
        return Response({"version": TEMPLATE_VERSION, "templates": list_templates()})


class DraftEndpoint(ConfigEndpoint):
    @transaction.atomic
    def post(self, request, project_id):
        project = self.project(request, project_id, lock=True)
        data = dto(request, "ConfigDraftCreateRequest")

        def apply():
            parent = revision(project, data["base_revision_id"]) if data["base_revision_id"] else None
            bindings.check_references(project, data["document"])
            row = revisions.draft(project, data["document"], parent)
            return revisions.render(row, active_champion(project))

        return Response(command(request, project, "create", data, apply), status=201)


class RevisionEndpoint(ConfigEndpoint):
    def get(self, request, project_id, revision_id):
        project = self.project(request, project_id)
        return Response(revisions.render(revision(project, revision_id), active_champion(project)))

    @transaction.atomic
    def put(self, request, project_id, revision_id):
        project = self.project(request, project_id, lock=True)

        def apply():
            row = revision(project, revision_id)
            row = revisions.update(row, data["expected_version"], data["document"])
            bindings.check_references(project, row.document)
            return revisions.render(row, active_champion(project))

        data = dto(request, "ConfigDraftUpdateRequest")
        return Response(command(request, project, f"update.{revision_id}", data, apply))

    @transaction.atomic
    def delete(self, request, project_id, revision_id):
        project = self.project(request, project_id, lock=True)
        row = revision(project, revision_id)
        if row.state not in ("draft", "validated"):
            raise RevisionError(
                "revision_immutable",
                "Published or superseded B4 policy revisions cannot be deleted.",
                409,
            )
        row.delete()
        return Response(status=204)


class RevisionMetadataEndpoint(ConfigEndpoint):
    @transaction.atomic
    def patch(self, request, project_id, revision_id):
        serializer = DisplayNameMetadataSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        project = self.project(request, project_id, lock=True, conflict_on_deleting=True)
        row = revision(project, revision_id)
        row.display_name = serializer.validated_data["display_name"]
        row.save(update_fields=["display_name"])
        return Response(revisions.render(row, active_champion(project)))


class ValidateEndpoint(ConfigEndpoint):
    def post(self, request, project_id):
        project = self.project(request, project_id)
        data = form_data(request.data)
        errors = validator.validate_dto("ConfigValidateRequest", data).errors
        if errors:
            return Response({"valid": False, "errors": render_issues(errors), "warnings": [],
                             "blocked": [], "unbound": [], "checksum": None})
        document = data["document"]
        current = revisions.current(project)
        is_current = bool(current and current.checksum == validator.checksum(document))
        ready = is_current and revisions.baseline_state(current, active_champion(project)) == "ready"
        result, _, _, _ = bindings.assess(project, document, published=is_current, baseline_ready=ready)
        return Response(result)


class ValidateRevisionEndpoint(ConfigEndpoint):
    @transaction.atomic
    def post(self, request, project_id, revision_id):
        project = self.project(request, project_id, lock=True)
        data = dto(request, "ConfigPublishRequest")
        row = revision(project, revision_id)
        revisions.check_publish(row, data["expected_version"])
        bindings.require_publishable(project, row.document)
        if row.state != "validated":
            row.state = "validated"
            row.version += 1
            row.save(update_fields=["state", "version", "updated_at"])
        return Response(revisions.render(row, active_champion(project)))


class PublishEndpoint(ConfigEndpoint):
    @transaction.atomic
    def post(self, request, project_id, revision_id):
        project = self.project(request, project_id, lock=True)
        data = dto(request, "ConfigPublishRequest")

        def apply():
            row = revision(project, revision_id)
            revisions.check_publish(row, data["expected_version"])
            bindings.require_publishable(project, row.document)
            bindings.protect_snapshot(project, row.document["bindings"]["dataset_id"], "revision", row.public_id)
            return revisions.render(revisions.publish(row), active_champion(project))

        return Response(command(request, project, "publish", {**data, "revision_id": str(revision_id)}, apply, required=True))


class CurrentEndpoint(ConfigEndpoint):
    def get(self, request, project_id):
        project = self.project(request, project_id)
        return Response(revisions.render_current(project))


class BaselineEndpoint(ConfigEndpoint):
    def get(self, request, project_id, revision_id):
        project = self.project(request, project_id)
        row = revision(project, revision_id)
        champion = active_champion(project)
        state = revisions.baseline_state(row, champion)
        job = row.baselines.filter(version=champion).first() if champion else None
        result = job.result if state == "ready" and job else {}
        fields = ("calibration_source", "calibration_version", "threshold", "class_mapping", "artifact_checksums",
                  "dataset_sha256", "revision_sha256", "split_digests", "reference_errors", "atc_threshold", "sha256")
        return Response({
            "id": str(job.public_id) if job else None,
            "display_name": effective_display_name(job.display_name, job.public_id, "baseline") if job else None,
            "is_default_name": is_default_display_name(job.display_name) if job else None,
            "state": state,
            "provenance": row.provenance,
            "pilot_lock_sha256": row.pilot_lock_sha256 or None,
            "reason": job.reason if job else "",
            "result": {key: result[key] for key in fields if key in result},
        })

    @transaction.atomic
    def post(self, request, project_id, revision_id):
        project = self.project(request, project_id, lock=True)
        row = revision(project, revision_id)

        def apply():
            run = baseline.begin(project, row)
            return {
                "id": str(run.public_id),
                "display_name": effective_display_name(run.display_name, run.public_id, "baseline"),
                "is_default_name": is_default_display_name(run.display_name),
                "state": run.state,
            }

        return Response(command(request, project, f"baseline.{revision_id}", {}, apply), status=202)


class BaselineMetadataEndpoint(ConfigEndpoint):
    @transaction.atomic
    def patch(self, request, project_id, revision_id, baseline_id):
        serializer = DisplayNameMetadataSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        project = self.project(request, project_id, lock=True, conflict_on_deleting=True)
        row = revision(project, revision_id)
        job = get_object_or_404(row.baselines.select_for_update(), public_id=baseline_id)
        job.display_name = serializer.validated_data["display_name"]
        job.save(update_fields=["display_name"])
        return Response({
            "id": str(job.public_id),
            "display_name": effective_display_name(job.display_name, job.public_id, "baseline"),
            "is_default_name": is_default_display_name(job.display_name),
            "state": job.state,
        })


class ListEndpoint(ConfigEndpoint):
    def get(self, request, project_id):
        project = self.project(request, project_id)
        rows = project.config_revisions.select_related("project", "parent").prefetch_related("baselines").order_by("-revision")
        if search := request.query_params.get("search"):
            rows = filter_by_display_name_or_id(rows, search, "config")
        ordering = request.query_params.get("ordering")
        if ordering == "display_name":
            rows = order_by_display_name(rows, "config", descending=False)
        elif ordering == "-display_name":
            rows = order_by_display_name(rows, "config", descending=True)
        elif cursor := request.query_params.get("cursor"):
            try:
                if len(cursor) > 14:
                    raise ValueError
                number = int(urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))
                if not 0 < number <= 2147483647 or self.encode_cursor(number) != cursor:
                    raise ValueError
            except (ValueError, Base64Error):
                raise InvalidRequest([validator.Issue("invalid_value", "/cursor", "Invalid revision cursor.")]) from None
            rows = rows.filter(revision__lt=number)
        page = list(rows[:101])
        champion = active_champion(project)
        next_cursor = (
            None
            if ordering in {"display_name", "-display_name"}
            else (self.encode_cursor(page[99].revision) if len(page) > 100 else None)
        )
        return Response({"items": [revisions.render(row, champion) for row in page[:100]],
                         "next_cursor": next_cursor})

    @staticmethod
    def encode_cursor(number):
        return urlsafe_b64encode(str(number).encode()).decode().rstrip("=")


class DiffEndpoint(ConfigEndpoint):
    def get(self, request, project_id):
        project = self.project(request, project_id)
        before = revision(project, request.query_params.get("from"))
        after = revision(project, request.query_params.get("to"))
        return Response({"from_revision": before.revision, "to_revision": after.revision,
                         "changes": list(revisions.changes(before.document, after.document))})


class ExportEndpoint(ConfigEndpoint):
    def get(self, request, project_id, revision_id):
        row = revision(self.project(request, project_id), revision_id)
        return Response(revisions.portable(row.document), headers={"Content-Disposition": "attachment; filename=ct-policy.json"})


class ImportEndpoint(ConfigEndpoint):
    @transaction.atomic
    def post(self, request, project_id):
        project = self.project(request, project_id, lock=True)
        data = form_data(request.data)
        if not isinstance(data, dict) or set(data) != {"document", "remap"} or not isinstance(data["remap"], dict):
            raise InvalidRequest([validator.Issue("invalid_value", "", "Provide an exported document and explicit bindings.")])
        result = validator.validate(data["document"], kind="ct.policy")
        if result.errors:
            raise InvalidRequest(result.errors)
        slots = data["document"]["bindings"]
        if any(slots.values()) or data["remap"].keys() != slots.keys():
            raise InvalidRequest([validator.Issue("invalid_value", "/remap", "Remap each slot in a portable export.")])
        document = {**data["document"], "bindings": data["remap"]}
        result = validator.validate(document, kind="ct.policy")
        if result.errors:
            raise InvalidRequest(result.errors)
        if any(document["bindings"][field] is None for field in ("champion_version_id", "dataset_id")):
            raise InvalidRequest([validator.Issue("missing_field", "/remap", "Select the destination Version and dataset.")])

        def apply():
            bindings.check_references(project, document)
            return revisions.render(revisions.draft(project, document), active_champion(project))

        return Response(command(request, project, "import", data, apply), status=201)

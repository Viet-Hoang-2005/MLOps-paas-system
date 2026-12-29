"""Owner-only controls for explicitly provisioned demo projects."""

from collections.abc import Mapping

from django.conf import settings
from django.db import transaction
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.exceptions import NotFound
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.catalog.models import ModelProject
from apps.ct import candidate
from apps.ct.api import idempotency_key
from apps.ctconfig.api import ContractJSONParser, InvalidRequest, dto, render_issues
from apps.ctconfig.revisions import RevisionError
from apps.scoring.service import Stop
from common.api.exceptions import Conflict
from common.contracts.validator import Issue
from common.display_names import (
    DisplayNameMetadataSerializer,
    effective_display_name,
    filter_by_display_name_or_id,
    is_default_display_name,
    order_by_display_name,
)

from . import dataset_replay, entitlements, matrix as matrix_service, replay_report, scenarios
from . import replay_sessions as sessions
from .models import REPLAY_TERMINAL, ReplayMatrix, ReplaySession

SELF_SERVICE_PERMISSIONS = ("ctconfig.use_self_service", "scoring.run_scoring", "catalog.add_dataset")


class ReplayAccess(BasePermission):
    def has_permission(self, request, view):
        return request.user.has_perm("experiments.control_replay") or request.user.has_perms(SELF_SERVICE_PERMISSIONS)


class Command(serializers.Serializer):
    expected_version = serializers.IntegerField(min_value=1)

    def validate(self, attrs):
        if self.initial_data.keys() - self.fields.keys():
            raise serializers.ValidationError("Unsupported replay fields.")
        return attrs


class Create(Command):
    project_id = serializers.UUIDField()
    bundle_id = serializers.CharField(max_length=255)
    episode_key = serializers.CharField(max_length=160)
    checksum = serializers.RegexField(r"^[a-f0-9]{64}$")
    mode = serializers.ChoiceField(choices=ReplaySession.MODES)


class ReplayEndpoint(APIView):
    permission_classes = (IsAuthenticated, ReplayAccess)

    def handle_exception(self, exc):
        if isinstance(exc, RevisionError):
            return Response(
                {"code": exc.code, "message": exc.message, "errors": render_issues(getattr(exc, "issues", []))},
                status=exc.status,
            )
        if isinstance(exc, Stop):
            return Response({"code": "feature_blocked", "message": "Pinned Version scoring is unavailable.", "errors": []},
                            status=409)
        return super().handle_exception(exc)

    def rows(self):
        user = self.request.user
        owned = sessions.projects(user)
        self_service = ReplaySession.objects.none()
        if (
            settings.CT_ENABLED and settings.CT_SELF_SERVICE_ENABLED and settings.SCORING_ENABLED
            and user.has_perms(SELF_SERVICE_PERMISSIONS) and entitlements.permits_replay(user)
        ):
            self_service = ReplaySession.objects.filter(
                project__in=owned, scenario_input__isnull=False
            )
        if user.has_perm("experiments.control_replay"):
            self_service |= ReplaySession.objects.filter(project__in=owned, scenario_input__isnull=True)
        return self_service.select_related("project", "scenario_input", "policy", "budget")


class ReplayList(ReplayEndpoint):
    def get(self, request):
        rows = self.rows().order_by("-pk")
        if search := request.query_params.get("search"):
            rows = filter_by_display_name_or_id(rows, search, "replay")
        ordering = request.query_params.get("ordering")
        if ordering == "display_name":
            rows = order_by_display_name(rows, "replay", descending=False)
        elif ordering == "-display_name":
            rows = order_by_display_name(rows, "replay", descending=True)
        return Response(
            {
                "bundles": (
                    [item for project in sessions.projects(request.user) for item in sessions.bundles(project)]
                    if request.user.has_perm("experiments.control_replay") else []
                ),
                "sessions": [sessions.snapshot(row) for row in rows],
            }
        )

    def post(self, request):
        if not isinstance(request.data, Mapping) or "bundle_id" not in request.data:
            data = dto(request, "ReplaySessionCreateRequest")
            return Response(dataset_replay.create(request.user, data, idempotency_key(request)), status=201)
        if not request.user.has_perm("experiments.control_replay"):
            raise NotFound()
        body = Create(data=request.data)
        body.is_valid(raise_exception=True)
        return Response(sessions.create(request.user, body.validated_data, idempotency_key(request)), status=201)


class ReplayDetail(ReplayEndpoint):
    def get(self, request, session_id):
        return Response(sessions.snapshot(get_object_or_404(self.rows(), public_id=session_id)))


class ReplaySessionMetadataEndpoint(ReplayEndpoint):
    @transaction.atomic
    def patch(self, request, session_id):
        serializer = DisplayNameMetadataSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        session = (
            ReplaySession.objects.select_related("project", "scenario_input", "policy", "budget")
            .filter(public_id=session_id, project__owner=request.user, project__is_active=True)
            .first()
        )
        if session is None:
            raise NotFound()
        if session.project.deletion_state != "active":
            raise Conflict("This project is being deleted and cannot be renamed.")
        if not self.rows().filter(pk=session.pk).exists():
            raise NotFound()
        locked = (
            ReplaySession.objects.select_for_update(of=("self",))
            .select_related("project", "scenario_input", "policy", "budget")
            .get(pk=session.pk)
        )
        locked.display_name = serializer.validated_data["display_name"]
        locked.save(update_fields=["display_name"])
        return Response(sessions.snapshot(locked))


class ReplayAction(ReplayEndpoint):
    def post(self, request, session_id, action):
        if action not in {"start", "pause", "resume", "advance", "stop"}:
            raise NotFound()
        body = Command(data=request.data)
        body.is_valid(raise_exception=True)
        return Response(
            sessions.command(
                request.user, session_id, action, body.validated_data["expected_version"], idempotency_key(request)
            )
        )


class CandidateEndpoint(ReplayEndpoint):
    def get(self, request, session_id):
        session = get_object_or_404(self.rows(), public_id=session_id, scenario_input__isnull=False)
        run = candidate.runs(session).first()
        return Response(candidate.view(run)) if run else JsonResponse(None, safe=False)


class CandidateDecision(ReplayEndpoint):
    class Decision(serializers.Serializer):
        run_id = serializers.UUIDField()

    def post(self, request, session_id, approved):
        session = get_object_or_404(self.rows(), public_id=session_id, scenario_input__isnull=False)
        body = self.Decision(data=request.data)
        body.is_valid(raise_exception=True)
        return Response(candidate.decide(session, body.validated_data["run_id"], request.user, approved=approved))


class CandidateRollback(ReplayEndpoint):
    class Rollback(serializers.Serializer):
        run_id = serializers.UUIDField()

    def post(self, request, session_id):
        session = get_object_or_404(self.rows(), public_id=session_id, scenario_input__isnull=False)
        body = self.Rollback(data=request.data)
        body.is_valid(raise_exception=True)
        return Response(candidate.rollback(session, body.validated_data["run_id"], request.user))


class ReplayReport(ReplayEndpoint):
    def get(self, request, session_id):
        session = get_object_or_404(self.rows(), public_id=session_id, scenario_input__isnull=False)
        if session.state not in REPLAY_TERMINAL:
            raise RevisionError("feature_blocked", "Finish or stop the Replay to export its report.")
        payload = replay_report.render(session)
        download = request.query_params.get("download")
        filename = f"replay-{session.public_id}"
        if download == "csv":
            return HttpResponse(replay_report.as_csv(payload), content_type="text/csv",
                                headers={"Content-Disposition": f'attachment; filename="{filename}.csv"'})
        response = Response(payload)
        if download == "json":
            response["Content-Disposition"] = f'attachment; filename="{filename}.json"'
        return response


class ReplayScenarios(ReplayEndpoint):
    parser_classes = (ContractJSONParser,)

    def project(self, request, project_id):
        project = get_object_or_404(sessions.projects(request.user), public_id=project_id)
        if not scenarios.allowed(project):
            raise NotFound()
        return project

    def post(self, request, project_id, preview=False):
        project = self.project(request, project_id)
        data = request.data
        if set(data) != {"document"}:
            data = dto(request, "ReplayScenarioPreviewRequest")
        response, manifest = scenarios.preview(project, data["document"])
        if preview:
            return Response(response)
        if not response["valid"]:
            raise InvalidRequest([Issue(**issue) for issue in response["errors"]])
        if manifest is None:
            return Response({"code": "feature_blocked", "message": "The Replay scenario has blocked features.", "errors": []},
                            status=422)
        scenario = scenarios.save(project, manifest, response["checksum"])
        return Response(
            {
                "id": str(scenario.public_id),
                "display_name": effective_display_name(scenario.display_name, scenario.public_id, "scenario"),
                "is_default_name": is_default_display_name(scenario.display_name),
                **response,
            },
            status=201,
        )

    def get(self, request, project_id, preview=False):
        if preview:
            raise NotFound()
        project = self.project(request, project_id)
        rows = project.replay_scenarios.order_by("-pk")
        if search := request.query_params.get("search"):
            rows = filter_by_display_name_or_id(rows, search, "scenario")
        ordering = request.query_params.get("ordering")
        if ordering == "display_name":
            rows = order_by_display_name(rows, "scenario", descending=False)
        elif ordering == "-display_name":
            rows = order_by_display_name(rows, "scenario", descending=True)
        return Response([
            {
                "id": str(row.public_id),
                "display_name": effective_display_name(row.display_name, row.public_id, "scenario"),
                "is_default_name": is_default_display_name(row.display_name),
                "document": row.manifest["document"],
                "checksum": row.checksum,
            }
            for row in rows
        ])


class ReplayScenarioMetadataEndpoint(ReplayEndpoint):
    @transaction.atomic
    def patch(self, request, project_id, scenario_id):
        serializer = DisplayNameMetadataSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        project = (
            ModelProject.objects.select_for_update()
            .filter(public_id=project_id, owner=request.user, is_active=True)
            .first()
        )
        if project is None:
            raise NotFound()
        if project.deletion_state != "active":
            raise Conflict("This project is being deleted and cannot be renamed.")
        if not scenarios.allowed(project):
            raise NotFound()
        row = get_object_or_404(project.replay_scenarios.select_for_update(), public_id=scenario_id)
        row.display_name = serializer.validated_data["display_name"]
        row.save(update_fields=["display_name"])
        return Response({
            "id": str(row.public_id),
            "display_name": effective_display_name(row.display_name, row.public_id, "scenario"),
            "is_default_name": is_default_display_name(row.display_name),
            "document": row.manifest["document"],
            "checksum": row.checksum,
        })


class ReplayMatrices(ReplayEndpoint):
    parser_classes = (ContractJSONParser,)

    def project(self, request, project_id):
        project = get_object_or_404(sessions.projects(request.user), public_id=project_id)
        if not scenarios.allowed(project):
            raise NotFound()
        return project

    def get(self, request, project_id, preview=False):
        if preview:
            raise NotFound()
        project = self.project(request, project_id)
        rows = project.replay_matrices.select_related("project").prefetch_related("cells").order_by("-pk")
        if search := request.query_params.get("search"):
            rows = filter_by_display_name_or_id(rows, search, "matrix")
        ordering = request.query_params.get("ordering")
        if ordering == "display_name":
            rows = order_by_display_name(rows, "matrix", descending=False)
        elif ordering == "-display_name":
            rows = order_by_display_name(rows, "matrix", descending=True)
        return Response([matrix_service.render_matrix(row, include_cells=False) for row in rows])

    def post(self, request, project_id, preview=False):
        project = self.project(request, project_id)
        if preview:
            response, _ = matrix_service.preview_matrix(project, request.data)
            return Response(response)
        return Response(
            matrix_service.create_matrix(request.user, project, request.data, idempotency_key(request)),
            status=201,
        )


class ReplayMatrixDetail(ReplayEndpoint):
    def get_matrix(self, request, matrix_id):
        owned = sessions.projects(request.user)
        if not (
            settings.CT_ENABLED and settings.CT_SELF_SERVICE_ENABLED and settings.SCORING_ENABLED
            and request.user.has_perms(SELF_SERVICE_PERMISSIONS) and entitlements.permits_replay(request.user)
        ):
            raise NotFound()
        return get_object_or_404(
            ReplayMatrix.objects.select_related("project"),
            project__in=owned,
            public_id=matrix_id,
        )

    def get(self, request, matrix_id):
        matrix = self.get_matrix(request, matrix_id)
        baseline_id = request.query_params.get("baseline_policy_id") or None
        payload = matrix_service.render_matrix(matrix, baseline_policy_id=baseline_id, include_cells=True)
        download = request.query_params.get("download")
        filename = f"matrix-{matrix.public_id}"
        if download == "csv":
            return HttpResponse(
                matrix_service.export_matrix_csv(payload),
                content_type="text/csv",
                headers={"Content-Disposition": f'attachment; filename="{filename}.csv"'},
            )
        response = Response(payload)
        if download == "json":
            response["Content-Disposition"] = f'attachment; filename="{filename}.json"'
        return response


class ReplayMatrixMetadataEndpoint(ReplayEndpoint):
    @transaction.atomic
    def patch(self, request, matrix_id):
        serializer = DisplayNameMetadataSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        if not (
            settings.CT_ENABLED and settings.CT_SELF_SERVICE_ENABLED and settings.SCORING_ENABLED
            and request.user.has_perms(SELF_SERVICE_PERMISSIONS) and entitlements.permits_replay(request.user)
        ):
            raise NotFound()
        matrix = (
            ReplayMatrix.objects.select_related("project")
            .filter(public_id=matrix_id, project__owner=request.user, project__is_active=True)
            .first()
        )
        if matrix is None:
            raise NotFound()
        if matrix.project.deletion_state != "active":
            raise Conflict("This project is being deleted and cannot be renamed.")
        locked = (
            ReplayMatrix.objects.select_for_update(of=("self",))
            .select_related("project")
            .prefetch_related("cells")
            .get(pk=matrix.pk)
        )
        locked.display_name = serializer.validated_data["display_name"]
        locked.save(update_fields=["display_name"])
        return Response(matrix_service.render_matrix(locked, include_cells=False))


class ReplayMatrixAction(ReplayEndpoint):
    def post(self, request, matrix_id, action):
        if action not in {"start", "pause", "resume", "stop", "retry_failed"}:
            raise NotFound()
        body = Command(data=request.data)
        body.is_valid(raise_exception=True)
        return Response(
            matrix_service.command_matrix(
                request.user, matrix_id, action, body.validated_data["expected_version"], idempotency_key(request)
            )
        )


class ReplayCompare(ReplayEndpoint):
    class CompareRequest(serializers.Serializer):
        session_ids = serializers.ListField(
            child=serializers.UUIDField(), min_length=2, max_length=20
        )
        baseline_policy_id = serializers.UUIDField(required=False, allow_null=True)

    def post(self, request):
        body = self.CompareRequest(data=request.data)
        body.is_valid(raise_exception=True)
        session_ids = body.validated_data["session_ids"]
        baseline_id = body.validated_data.get("baseline_policy_id")
        qs = self.rows().filter(public_id__in=session_ids, scenario_input__isnull=False)
        if qs.count() != len(set(session_ids)):
            raise NotFound()
        return Response(
            matrix_service.compare_ad_hoc_sessions(
                qs, baseline_policy_id=str(baseline_id) if baseline_id else None
            )
        )

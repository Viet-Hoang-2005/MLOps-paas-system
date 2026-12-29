"""Owner CT endpoints and request-scoped Evaluator feedback."""

from django.conf import settings
from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.exceptions import NotFound, PermissionDenied, ValidationError
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.catalog.models import ModelProject
from apps.ct.evidence import late_predictions
from apps.ct.labeling import issue_evaluator_token, release, request_result, reserve, submit_feedback
from apps.ct.models import EvidenceWindow, LabelRequest
from apps.ct.quality import decision_evidence, episode_active, quality_point, quality_windows
from common.api.exceptions import Conflict
from common.display_names import (
    DisplayNameMetadataSerializer,
    effective_display_name,
    filter_by_display_name_or_id,
    is_default_display_name,
    order_by_display_name,
)
from ct_statistics import POOLS


class Reservation(serializers.Serializer):
    purpose = serializers.ChoiceField(choices=POOLS)
    count = serializers.IntegerField(min_value=1, max_value=20000)
    round = serializers.IntegerField(min_value=1, max_value=32767)
    expires_at = serializers.DateTimeField()


class FeedbackInput(serializers.Serializer):
    item_id = serializers.UUIDField()
    label = serializers.ChoiceField(choices=("0", "1"))


def idempotency_key(request):
    key = request.headers.get("Idempotency-Key", "").strip()
    if not key or len(key) > 120:
        raise ValidationError({"Idempotency-Key": "Provide a non-empty key of at most 120 characters."})
    return key


def enabled():
    if not settings.CT_ENABLED:
        raise NotFound()


class OwnerEndpoint(APIView):
    permission_classes = (IsAuthenticated,)

    def project(self, request, project_id):
        enabled()
        return get_object_or_404(ModelProject, public_id=project_id, owner=request.user, is_active=True)

    def label_request(self, request, project_id, request_id):
        project = self.project(request, project_id)
        return get_object_or_404(LabelRequest.objects.select_related("window"), window__project=project, public_id=request_id)


def paginate(view, request, project, rows, render):
    from rest_framework.pagination import PageNumberPagination

    paginator = PageNumberPagination()
    paginator.page_size = 30
    page = paginator.paginate_queryset(rows, request, view=view)
    response = paginator.get_paginated_response([render(row) for row in page])
    response.data["episode_active"] = episode_active(project, request.query_params.get("episode_key"))
    return response


class QualityHistoryEndpoint(OwnerEndpoint):
    def get(self, request, project_id):
        project = self.project(request, project_id)
        windows = quality_windows(project, request.query_params.get("episode_key"))
        return paginate(self, request, project, windows, quality_point)


def evidence_result(window):
    return {
        "id": str(window.public_id), "ordinal": window.ordinal, "champion_id": str(window.champion.public_id),
        "policy_version": window.policy.version, "starts_at": window.starts_at, "ends_at": window.ends_at,
        "status": window.status, "sample_count": window.sample_count, "reason": window.evidence_issue or None,
        "sealed_at": window.sealed_at, "checksum": window.prediction_manifest_checksum or None,
        "estimator": window.estimator, "drift": window.drift,
    }


def ordered_windows(project):
    # Ordinals restart on each policy change, including cutover within an episode.
    return project.evidence_windows.select_related("policy", "champion").order_by("-policy__version", "-ordinal", "-pk")


class EvidenceListEndpoint(OwnerEndpoint):
    def get(self, request, project_id):
        project = self.project(request, project_id)
        windows = ordered_windows(project)
        if episode := request.query_params.get("episode_key"):
            windows = windows.filter(budget__project=project, budget__episode_key=episode)
        else:
            windows = windows.exclude(replay_sessions__scenario_input__isnull=False)
        return paginate(self, request, project, windows, evidence_result)


class EvidenceDetailEndpoint(OwnerEndpoint):
    def get(self, request, project_id, window_id):
        from .quality import window_events

        project = self.project(request, project_id)
        window = get_object_or_404(
            EvidenceWindow.objects.select_related("policy", "champion", "budget").prefetch_related(
                "label_requests",
            ),
            project=project,
            public_id=window_id,
        )
        decisions = list(
            window.decisions.select_related("policy", "maintenance_run", "maintenance_run__evaluation_gate").order_by(
                "evaluation_attempt"
            )
        )
        return Response({
            **evidence_result(window),
            "episode_key": window.budget.episode_key,
            "late_count": late_predictions(window).count(),
            "decisions": [{
                "id": row.public_id, "action": row.action, "reason": row.reason_code, "evidence": decision_evidence(row),
                "labels": {pool: getattr(row, f"{pool}_label_count") for pool in POOLS}, "decided_at": row.decided_at,
            } for row in decisions],
            "events": window_events(window, decisions),
        })


class LabelRequestListEndpoint(OwnerEndpoint):
    def get(self, request, project_id):
        project = self.project(request, project_id)
        rows = LabelRequest.objects.filter(window__project=project).select_related("window")
        if episode := request.query_params.get("episode_key"):
            rows = rows.filter(budget__project=project, budget__episode_key=episode)
        else:
            rows = rows.exclude(window__replay_sessions__scenario_input__isnull=False)
        status = request.query_params.get("status")
        if status:
            rows = rows.filter(status=status)
        return paginate(self, request, project, rows.order_by("-requested_at", "-pk"), lambda row: {
            "id": row.public_id, "window_id": row.window.public_id, "status": row.status,
            "purpose": row.purpose, "requested_count": row.requested_count, "expires_at": row.expires_at,
        })


def run_result(run):
    result = {
        "id": run.public_id,
        "display_name": effective_display_name(run.display_name, run.public_id, "maintenance"),
        "is_default_name": is_default_display_name(run.display_name),
        "state": run.state, "reason": run.error_message, "decision_id": run.decision.public_id,
        "window_id": run.decision.window.public_id, "created_at": run.created_at, "completed_at": run.completed_at,
        "cutover_at": run.cutover_at,
    }
    for name in ("training_job", "build", "candidate", "deployment", "previous_deployment",
                 "expected_deployment", "expected_champion", "dataset_snapshot"):
        result[f"{name}_id"] = str(value.public_id) if (value := getattr(run, name)) else None
    result["training_job_display_name"] = (
        effective_display_name(run.training_job.display_name, run.training_job.public_id, "training")
        if run.training_job_id
        else None
    )
    result["build_display_name"] = (
        effective_display_name(run.build.display_name, run.build.public_id, "build")
        if run.build_id
        else None
    )
    result["deployment_display_name"] = (
        effective_display_name(run.deployment.display_name, run.deployment.public_id, "deploy")
        if run.deployment_id
        else None
    )
    result["previous_deployment_display_name"] = (
        effective_display_name(
            run.previous_deployment.display_name, run.previous_deployment.public_id, "deploy"
        )
        if run.previous_deployment_id
        else None
    )
    return result


def maintenance_runs(project):
    return project.maintenance_runs.select_related(
        "decision__window", "training_job", "build", "candidate", "deployment", "previous_deployment",
        "expected_deployment", "expected_champion", "dataset_snapshot",
    )


class MaintenanceRunListEndpoint(OwnerEndpoint):
    def get(self, request, project_id):
        project = self.project(request, project_id)
        rows = maintenance_runs(project).order_by("-created_at", "-pk")
        if episode := request.query_params.get("episode_key"):
            rows = rows.filter(decision__window__budget__project=project, decision__window__budget__episode_key=episode)
        if search := request.query_params.get("search"):
            rows = filter_by_display_name_or_id(rows, search, "maintenance")
        ordering = request.query_params.get("ordering")
        if ordering == "display_name":
            rows = order_by_display_name(rows, "maintenance", descending=False)
        elif ordering == "-display_name":
            rows = order_by_display_name(rows, "maintenance", descending=True)
        return paginate(self, request, project, rows, run_result)


class MaintenanceRunMetadataEndpoint(OwnerEndpoint):
    @transaction.atomic
    def patch(self, request, project_id, run_id):
        serializer = DisplayNameMetadataSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        project = ModelProject.objects.select_for_update().filter(
            public_id=project_id, owner=request.user, is_active=True
        ).first()
        enabled()
        if project is None:
            raise NotFound()
        if project.deletion_state != "active":
            raise Conflict("This project is being deleted and cannot be renamed.")
        run = get_object_or_404(
            project.maintenance_runs.select_for_update(of=("self",)),
            public_id=run_id,
        )
        run.display_name = serializer.validated_data["display_name"]
        run.save(update_fields=["display_name"])
        loaded = maintenance_runs(project).get(pk=run.pk)
        return Response(run_result(loaded))


class MaintenanceRunDetailEndpoint(OwnerEndpoint):
    def get(self, request, project_id, run_id):
        from apps.ct import candidate

        run = get_object_or_404(maintenance_runs(self.project(request, project_id)), public_id=run_id)
        gate = getattr(run, "evaluation_gate", None)
        cand = candidate.view(run)
        result = {
            **run_result(run),
            "steps": list(run.step_attempts.order_by("pk").values(
                "public_id", "step", "attempt_number", "status", "started_at", "completed_at",
            )),
            "gate": {
                "id": gate.public_id, "status": gate.status, "reason": gate.reason, "metric": gate.metric_name,
                "candidate": gate.candidate_value, "champion": gate.champion_value, "margin": gate.margin,
                "historical": gate.historical_result, "checksum": gate.evidence_checksum,
            } if gate else None,
            "can_approve": cand["can_approve"],
            "can_reject": cand["can_reject"],
            "can_rollback": cand["can_rollback"],
            "rollback_mode": cand["rollback_mode"],
            "previous_version": cand["previous_version"],
            "cutover_mode": run.decision.policy.config.get("cutover_mode"),
            "cutover_source": run.recipe.get("cutover_source"),
        }
        return Response(result)


class MaintenanceRunDecisionEndpoint(OwnerEndpoint):
    def post(self, request, project_id, run_id, approved):
        from apps.ct import candidate
        from apps.ctconfig.revisions import RevisionError

        project = self.project(request, project_id)
        try:
            return Response(candidate.decide_live_run(project, run_id, request.user, approved=approved))
        except RevisionError as exc:
            return Response({"code": exc.code, "message": exc.message}, status=exc.status)


class MaintenanceRunRollbackEndpoint(OwnerEndpoint):
    def post(self, request, project_id, run_id):
        from apps.ct import candidate
        from apps.ctconfig.revisions import RevisionError

        project = self.project(request, project_id)
        try:
            return Response(candidate.rollback_live_run(project, run_id, request.user))
        except RevisionError as exc:
            return Response({"code": exc.code, "message": exc.message}, status=exc.status)


class LabelingInboxEndpoint(OwnerEndpoint):
    def get(self, request, project_id):
        from django.http import HttpResponse

        from apps.ct import inbox

        project = self.project(request, project_id)
        if request.query_params.get("download") == "csv":
            return HttpResponse(
                inbox.export_inbox_csv(project),
                content_type="text/csv",
                headers={"Content-Disposition": f'attachment; filename="labeling-inbox-{project.public_id}.csv"'},
            )
        status = request.query_params.get("status", "reserved")
        purpose = request.query_params.get("purpose", "all")
        try:
            page = max(1, int(request.query_params.get("page", "1")))
            page_size = min(100, max(1, int(request.query_params.get("page_size", "50"))))
        except ValueError:
            page, page_size = 1, 50
        return Response(inbox.list_inbox(project, status=status, purpose=purpose, page=page, page_size=page_size))


class FeedbackUploadEndpoint(OwnerEndpoint):
    def post(self, request, project_id):
        from rest_framework.exceptions import ValidationError

        from apps.ct import inbox

        project = self.project(request, project_id)
        key = idempotency_key(request)
        uploaded = request.FILES.get("file")
        if uploaded is not None:
            rows = inbox.parse_csv_rows(uploaded.read())
        elif isinstance(request.data, dict) and isinstance(request.data.get("rows"), list):
            raw_rows = request.data["rows"]
            if len(raw_rows) > inbox.MAX_FEEDBACK_ROWS:
                raise ValidationError({"rows": f"Upload exceeds the {inbox.MAX_FEEDBACK_ROWS} row limit."})
            rows = [
                (
                    idx + 1,
                    str(item.get("prediction_id") or "").strip() if isinstance(item, dict) else "",
                    str(item.get("label") if item.get("label") is not None else "").strip() if isinstance(item, dict) else "",
                )
                for idx, item in enumerate(raw_rows)
            ]
        else:
            raise ValidationError({"file": "Provide a CSV 'file' upload or a JSON 'rows' array."})
        return Response(inbox.upload_feedback(project, rows, batch_key=key))


class LabelRequestCreateEndpoint(OwnerEndpoint):
    def post(self, request, project_id, window_id):
        project = self.project(request, project_id)
        window = get_object_or_404(EvidenceWindow, project=project, public_id=window_id)
        serializer = Reservation(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response(reserve(window, serializer.validated_data, idempotency_key(request)), status=201)


class LabelRequestDetailEndpoint(OwnerEndpoint):
    def get(self, request, project_id, request_id):
        return Response(request_result(self.label_request(request, project_id, request_id)))


class LabelRequestCancelEndpoint(OwnerEndpoint):
    def post(self, request, project_id, request_id):
        return Response(release(self.label_request(request, project_id, request_id), key=idempotency_key(request)))


class EvaluatorTokenEndpoint(OwnerEndpoint):
    def post(self, request, project_id, request_id):
        row = self.label_request(request, project_id, request_id)
        response = Response({"token": issue_evaluator_token(row), "expires_at": row.expires_at})
        response["Cache-Control"] = "no-store"
        return response


def feedback_response(request, row, **kwargs):
    serializer = FeedbackInput(data=request.data)
    serializer.is_valid(raise_exception=True)
    return Response(
        submit_feedback(row, key=idempotency_key(request), **serializer.validated_data, **kwargs), status=201
    )


class OwnerFeedbackEndpoint(OwnerEndpoint):
    def post(self, request, project_id, request_id):
        return feedback_response(request, self.label_request(request, project_id, request_id))


class CtResetEndpoint(OwnerEndpoint):
    def delete(self, request, project_id):
        from apps.ct.deletion import reset_project_ct

        project = self.project(request, project_id)
        return Response(reset_project_ct(project))


class EvaluatorFeedbackEndpoint(APIView):
    authentication_classes = ()
    permission_classes = (AllowAny,)

    def post(self, request, request_id):
        enabled()
        scheme, _, token = request.headers.get("Authorization", "").partition(" ")
        if scheme.lower() != "bearer" or not token:
            raise PermissionDenied("A valid evaluator token is required.")
        row = LabelRequest.objects.select_related("window").filter(public_id=request_id).first()
        if not row:
            raise PermissionDenied("Invalid or expired evaluator token.")
        return feedback_response(request, row, evaluator_token=token)

"""Owner CT endpoints and request-scoped Evaluator feedback."""

from django.conf import settings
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


def evidence_result(window):
    return {
        "id": str(window.public_id), "ordinal": window.ordinal, "champion_id": str(window.champion.public_id),
        "policy_version": window.policy.version, "starts_at": window.starts_at, "ends_at": window.ends_at,
        "status": window.status, "sample_count": window.sample_count, "reason": window.evidence_issue or None,
        "sealed_at": window.sealed_at, "checksum": window.prediction_manifest_checksum or None,
        "estimator": window.estimator, "drift": window.drift,
    }


class EvidenceListEndpoint(OwnerEndpoint):
    def get(self, request, project_id):
        project = self.project(request, project_id)
        windows = project.evidence_windows.select_related("policy", "champion").order_by("-starts_at", "-pk")
        from rest_framework.pagination import PageNumberPagination

        paginator = PageNumberPagination()
        paginator.page_size = 30
        page = paginator.paginate_queryset(windows, request, view=self)
        return paginator.get_paginated_response([evidence_result(window) for window in page])


class EvidenceDetailEndpoint(OwnerEndpoint):
    def get(self, request, project_id, window_id):
        project = self.project(request, project_id)
        window = get_object_or_404(EvidenceWindow.objects.select_related("policy", "champion"), project=project, public_id=window_id)
        return Response({**evidence_result(window), "late_count": late_predictions(window).count()})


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

"""Owner-only controls for explicitly provisioned demo projects."""

from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.exceptions import NotFound
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.ct.api import idempotency_key

from . import replay_sessions as sessions
from .models import ReplaySession


class ReplayAccess(BasePermission):
    def has_permission(self, request, view):
        return request.user.has_perm("experiments.control_replay")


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

    def rows(self):
        return ReplaySession.objects.filter(project__in=sessions.projects(self.request.user)).select_related("project")


class ReplayList(ReplayEndpoint):
    def get(self, request):
        return Response(
            {
                "bundles": [item for project in sessions.projects(request.user) for item in sessions.bundles(project)],
                "sessions": [sessions.snapshot(row) for row in self.rows().order_by("-pk")],
            }
        )

    def post(self, request):
        body = Create(data=request.data)
        body.is_valid(raise_exception=True)
        return Response(sessions.create(request.user, body.validated_data, idempotency_key(request)), status=201)


class ReplayDetail(ReplayEndpoint):
    def get(self, request, session_id):
        return Response(sessions.snapshot(get_object_or_404(self.rows(), public_id=session_id)))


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

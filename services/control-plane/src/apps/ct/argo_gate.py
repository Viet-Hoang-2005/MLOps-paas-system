"""Scoped Gate submission, spec delivery and Argo recovery."""

import re
import uuid
from datetime import timedelta

from django.conf import settings
from django.core import signing
from django.core.cache import cache
from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.ct import gate
from apps.ct.models import MaintenanceRun, MaintenanceStepAttempt
from infrastructure.execution.argo_client import ArgoWebhookClient
from infrastructure.storage import S3Storage

TERMINAL = {"completed", "failed", "stopped"}
DEADLINE = timedelta(hours=1)


def _token(attempt, purpose):
    return signing.dumps(str(attempt.public_id), salt=f"ct-argo-gate:{purpose}")


def _authorize(request, attempt_id, purpose):
    scheme, _, token = request.headers.get("Authorization", "").partition(" ")
    try:
        if scheme != "Bearer" or signing.loads(token, salt=f"ct-argo-gate:{purpose}", max_age=3600) != str(attempt_id):
            raise signing.BadSignature
    except signing.BadSignature:
        raise PermissionDenied("Invalid Gate capability.") from None


def _trigger(url, payload, attempt, operation):
    key = f"ct-gate:{attempt.public_id}:{operation}"
    if cache.add(key, True, timeout=30):
        try:
            ArgoWebhookClient().trigger(url, payload)
        except Exception:
            cache.delete(key)
            raise


def _identity(run, attempt):
    return {
        "resource_id": str(attempt.public_id),
        "run_id": str(run.public_id),
        "project_id": str(run.project.public_id),
        "tenant_id": run.project.owner.tenant_id,
    }


def _observe(run, attempt, *, stop_requested=False):
    _trigger(settings.ARGO_RECONCILE_WEBHOOK_URL, {
        **_identity(run, attempt),
        "kind": "ct-gate",
        "stop": stop_requested,
        "callback_url": (
            f"{settings.CONTROL_PLANE_INTERNAL_URL}/internal/executions/ct-gate/{attempt.public_id}/observations/"
        ),
        "callback_token": _token(attempt, "stop" if stop_requested else "observe"),
    }, attempt, "stop" if stop_requested else "observe")


def inspect_or_dispatch(run, attempt, storage):
    observation = attempt.workflow_observation
    if observation.get("status") == "completed":
        claimed = observation.get("sha256", "")
        return attempt.workflow_uid, gate.read_result(run, attempt, storage, claimed), claimed
    if observation.get("status") in {"failed", "stopped"}:
        return attempt.workflow_uid, {"status": "error", "reason": "gate_runtime_failed"}, ""
    if not attempt.workflow_uid:
        _trigger(settings.ARGO_CT_GATE_WEBHOOK_URL, {
            **_identity(run, attempt),
            "spec_url": f"{settings.CONTROL_PLANE_INTERNAL_URL}/internal/ct/gate-attempts/{attempt.public_id}/spec/",
            "spec_token": _token(attempt, "spec"),
        }, attempt, "submit")
    _observe(run, attempt)
    return attempt.workflow_uid, None, ""


def stop(run, attempt):
    if attempt.workflow_observation.get("status") == "stopped":
        return True
    _observe(run, attempt, stop_requested=True)
    return False


class GateEndpoint(APIView):
    authentication_classes = ()
    permission_classes = (AllowAny,)


class GateSpecEndpoint(GateEndpoint):
    def get(self, request, attempt_id):
        from apps.ct.pipeline import run_query

        _authorize(request, attempt_id, "spec")
        attempt = MaintenanceStepAttempt.objects.filter(
            public_id=attempt_id, backend="argo", step__in=("gate", "baseline"),
            status="running", run__state="awaiting_gate", run__project__deletion_state="active",
            started_at__gt=timezone.now() - DEADLINE,
        ).first()
        if not settings.CT_ENABLED or attempt is None:
            raise PermissionDenied("Gate attempt is inactive.")
        run = run_query().get(pk=attempt.run_id)
        return Response(gate.specification(run, attempt, S3Storage()), headers={"Cache-Control": "no-store"})


class GateObservationEndpoint(GateEndpoint):
    @transaction.atomic
    def post(self, request, attempt_id):
        if not isinstance(request.data, dict):
            raise PermissionDenied("Invalid Gate observation.")
        status = request.data.get("status")
        _authorize(request, attempt_id, "stop" if status == "stopped" else "observe")
        attempt = MaintenanceStepAttempt.objects.select_for_update().filter(
            public_id=attempt_id, backend="argo", step__in=("gate", "baseline"),
        ).first()
        if not attempt or not isinstance(status, str) or status not in {"running", *TERMINAL}:
            return Response({"status": "ignored"})
        if status != "stopped" and attempt.run.state not in MaintenanceRun.ACTIVE_STATES:
            return Response({"status": "ignored"})
        current = attempt.workflow_observation.get("status")
        if current == "stopped" or (current in TERMINAL and status != "stopped"):
            return Response({"status": "ignored"})
        try:
            uid = str(uuid.UUID(str(request.data.get("workflow_uid"))))
        except ValueError:
            return Response({"status": "ignored"})
        if attempt.workflow_uid and attempt.workflow_uid != uid:
            # A cleanup tombstone can replace an expired Workflow after it is gone.
            if status != "stopped" or request.data.get("tombstone") is not True:
                return Response({"status": "ignored"})
        claimed = request.data.get("sha256", "")
        if status == "completed" and (not isinstance(claimed, str) or not re.fullmatch(r"[a-f0-9]{64}", claimed)):
            status, claimed = "failed", ""
        attempt.workflow_uid = uid
        attempt.workflow_observation = {"status": status, "sha256": claimed if status == "completed" else ""}
        attempt.save(update_fields=["workflow_uid", "workflow_observation"])
        return Response({"status": "accepted"})

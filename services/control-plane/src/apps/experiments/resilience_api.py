import os

from django.conf import settings
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.catalog.models import ModelProject
from common.api.exceptions import Conflict

from . import admin_service, resilience_lab
from .models import RESILIENCE_EXEC_TERMINAL, ResilienceExecution, ResilienceRun
from .rq2 import GROUPS, MILESTONES, PROTOCOL, aggregates, recovery, utc


class ResilienceViewAccess(BasePermission):
    def has_permission(self, request, view):
        user = request.user
        return bool(
            user.is_staff
            or user.has_perm("experiments.view_benchmarkreport")
            or user.has_perm("experiments.view_resiliencerun")
        )


class OperatorResilienceAccess(BasePermission):
    def has_permission(self, request, view):
        user = request.user
        return bool(user.is_superuser or user.has_perm("experiments.run_resilience"))


class Filters(serializers.Serializer):
    project_id = serializers.UUIDField(source="project__public_id", required=False)
    scenario = serializers.IntegerField(min_value=1, max_value=5, required=False)
    variant = serializers.SlugField(required=False)
    seed = serializers.IntegerField(min_value=1, max_value=2147483647, required=False)
    revision = serializers.SlugField(required=False)
    outcome = serializers.ChoiceField(choices=["passed", "failed", "timeout"], required=False)

    def validate(self, attrs):
        for key, values in self.initial_data.lists():
            if len(values) != 1 or not values[0] or key not in {*self.fields, "from", "to"}:
                raise serializers.ValidationError({key: "Expected one supported filter."})
            if key in ("from", "to"):
                try:
                    attrs["injected_at__gte" if key == "from" else "injected_at__lte"] = utc(values[0])
                except ValueError:
                    raise serializers.ValidationError({key: "Expected an ISO UTC timestamp."})
        if "injected_at__gte" in attrs and "injected_at__lte" in attrs and attrs["injected_at__gte"] > attrs["injected_at__lte"]:
            raise serializers.ValidationError("Reversed time range.")
        return attrs


def summary(run):
    def since_injection(end):
        return (end - run.injected_at).total_seconds() if end and run.injected_at else None

    return {
        "id": str(run.public_id), "project_id": str(run.project.public_id),
        "scenario": run.scenario, "variant": run.variant, "seed": run.seed, "revision": run.revision,
        "attempt": run.attempt, "logical_jobs": run.logical_jobs, "warmup": run.warmup,
        "outcome": run.outcome, "reason": run.reason, "invariants": run.invariants,
        "invariant_reasons": run.invariant_reasons,
        **{f"{key}_at": getattr(run, f"{key}_at") for key in MILESTONES},
        "recovery_seconds": recovery(run), "impact_seconds": since_injection(run.recovered_at),
        "detection_seconds": since_injection(run.detected_at), "predict_interruption_seconds": run.predict_interruption_seconds,
        "handling_seconds": since_injection(run.detected_at) if run.outcome == "passed" and not run.restored_at else None,
    }


class ResilienceEndpoint(APIView):
    permission_classes = (IsAuthenticated, ResilienceViewAccess)

    def get(self, request, run_id=None):
        if request.user.is_staff or request.user.has_perm("experiments.run_resilience"):
            runs = ResilienceRun.objects.select_related("project")
        else:
            runs = ResilienceRun.objects.filter(owner=request.user, project__owner=request.user).select_related("project")
        if run_id:
            run = get_object_or_404(runs, public_id=run_id)
            stamps = [int(utc(row["at"]).timestamp() * 1000) for row in run.timeline + run.probes]
            return Response({
                **summary(run), "business_ids": run.business_ids, "log_refs": run.log_refs,
                "timeline": run.timeline, "probes": run.probes, "probe_seconds": PROTOCOL["probe_seconds"],
                "grafana_range": {"from": min(stamps), "to": max(stamps)},
            })
        query = Filters(data=request.query_params)
        query.is_valid(raise_exception=True)
        runs = runs.filter(**query.validated_data).defer("probes", "timeline", "log_refs", "business_ids")
        rows = [summary(run) for run in runs.order_by("-injected_at", "-pk")]
        return Response({"runs": rows, "aggregates": list(aggregates(rows))})


def render_execution(row):
    return {
        "id": str(row.public_id),
        "project_id": str(row.project.public_id),
        "project_name": row.project.name,
        "operator_email": row.operator.email,
        "variant": row.variant,
        "seed": row.seed,
        "revision": row.revision,
        "warmup": row.warmup,
        "state": row.state,
        "stop_requested": row.stop_requested,
        "stop_requested_at": row.stop_requested_at.isoformat() if row.stop_requested_at else None,
        "cleanup_verified": row.cleanup_verified,
        "cleanup_confirmed_by": row.cleanup_confirmed_by.email if row.cleanup_confirmed_by_id else None,
        "cleanup_confirmed_at": row.cleanup_confirmed_at.isoformat() if row.cleanup_confirmed_at else None,
        "cleanup_note": row.cleanup_note,
        "result_run_id": str(row.result_run.public_id) if row.result_run_id else None,
        "error": row.error or None,
        "created_at": row.created_at.isoformat(),
        "started_at": row.started_at.isoformat() if row.started_at else None,
        "finished_at": row.finished_at.isoformat() if row.finished_at else None,
    }


def approved_variants():
    in_cluster = bool(os.environ.get("KUBERNETES_SERVICE_HOST"))
    items = []
    for variant, group in GROUPS.items():
        if variant not in resilience_lab.SCENARIOS:
            continue
        requires_cluster = variant in resilience_lab.CLUSTER_VARIANTS
        items.append({
            "variant": variant,
            "group": group["group"],
            "kind": "mttr" if variant in group["mttr"] else "invariant",
            "requires_cluster": requires_cluster,
            "available": (not requires_cluster) or in_cluster,
            "fault": PROTOCOL["variants"].get(variant, {}).get("fault", ""),
        })
    return items


class ResilienceOperatorEndpoint(APIView):
    permission_classes = (IsAuthenticated, OperatorResilienceAccess)

    def get(self, request):
        targets = ModelProject.objects.filter(
            owner=request.user, is_active=True, deletion_state="active", name__iexact="rq2-resilience"
        ).order_by("-created_at")
        executions = ResilienceExecution.objects.select_related(
            "project", "operator", "cleanup_confirmed_by", "result_run"
        ).order_by("-created_at")[:30]
        return Response({
            "enabled": bool(getattr(settings, "RESILIENCE_OPERATOR_WEB_ENABLED", False)),
            "target_projects": [{"id": str(p.public_id), "name": p.name} for p in targets],
            "approved_variants": approved_variants(),
            "executions": [render_execution(row) for row in executions],
        })


class ResilienceExecutionCreateEndpoint(APIView):
    permission_classes = (IsAuthenticated, OperatorResilienceAccess)

    class Body(serializers.Serializer):
        project_id = serializers.UUIDField()
        variant = serializers.SlugField(max_length=48)
        seed = serializers.IntegerField(min_value=1, max_value=2147483647, default=1)
        revision = serializers.SlugField(max_length=80)
        warmup = serializers.BooleanField(default=False)

    @transaction.atomic
    def post(self, request):
        from .tasks import run_operator_resilience

        if not getattr(settings, "RESILIENCE_OPERATOR_WEB_ENABLED", False):
            return Response(
                {"code": "feature_disabled", "message": "Operator resilience Web execution is disabled on this environment."},
                status=403,
            )
        body = self.Body(data=request.data)
        body.is_valid(raise_exception=True)
        data = body.validated_data

        project = get_object_or_404(
            ModelProject,
            public_id=data["project_id"],
            owner=request.user,
            is_active=True,
            deletion_state="active",
        )
        if project.name.lower() != "rq2-resilience":
            return Response(
                {"code": "invalid_target", "message": "Resilience fault injection is restricted to the isolated 'rq2-resilience' target project."},
                status=400,
            )
        variant = data["variant"]
        if variant not in resilience_lab.SCENARIOS:
            return Response(
                {"code": "invalid_variant", "message": f"Variant '{variant}' is not an approved driven resilience scenario."},
                status=400,
            )
        if variant in resilience_lab.CLUSTER_VARIANTS and not os.environ.get("KUBERNETES_SERVICE_HOST"):
            return Response(
                {"code": "cluster_required", "message": f"Variant '{variant}' requires an in-cluster K3s lab target."},
                status=400,
            )
        if ResilienceExecution.objects.exclude(state__in=RESILIENCE_EXEC_TERMINAL).exists():
            raise Conflict("Another resilience execution is currently active.")

        execution = ResilienceExecution.objects.create(
            operator=request.user,
            project=project,
            variant=variant,
            seed=data["seed"],
            revision=data["revision"],
            warmup=data["warmup"],
            state="queued",
        )
        admin_service.record_audit(
            request.user,
            "rq2.execution.start",
            "ResilienceExecution",
            execution.public_id,
            f"Started resilience variant '{variant}' (seed={data['seed']}) on {project.name}",
            {"project_id": str(project.public_id), "variant": variant, "seed": data["seed"], "revision": data["revision"]},
        )
        exec_id = str(execution.public_id)
        transaction.on_commit(lambda: run_operator_resilience.delay(exec_id))
        return Response(render_execution(execution), status=201)


class ResilienceExecutionActionEndpoint(APIView):
    permission_classes = (IsAuthenticated, OperatorResilienceAccess)

    @transaction.atomic
    def post(self, request, execution_id, action):
        execution = get_object_or_404(
            ResilienceExecution.objects.select_for_update(of=("self",)).select_related(
                "project", "operator", "cleanup_confirmed_by", "result_run"
            ),
            public_id=execution_id,
        )
        now = timezone.now()
        if action == "stop":
            if execution.state in RESILIENCE_EXEC_TERMINAL:
                raise Conflict("This resilience execution has already finished.")
            execution.stop_requested = True
            execution.stop_requested_at = execution.stop_requested_at or now
            if execution.state == "queued":
                execution.state = "stopped"
                execution.finished_at = now
                execution.cleanup_verified = True
                execution.cleanup_note = "Stopped before fault injection."
            else:
                execution.state = "stopping"
            execution.save()
            admin_service.record_audit(
                request.user,
                "rq2.execution.stop",
                "ResilienceExecution",
                execution.public_id,
                f"Requested stop for resilience execution '{execution.variant}'",
                {"state": execution.state},
            )
            return Response(render_execution(execution))

        if action == "confirm-cleanup":
            if execution.state not in RESILIENCE_EXEC_TERMINAL:
                raise Conflict("Wait for the resilience execution to finish or stop before confirming cleanup.")
            residual = ModelProject.objects.filter(
                owner=execution.operator, name__startswith="rq2-lab-"
            ).count()
            if residual > 0:
                return Response(
                    {
                        "code": "cleanup_incomplete",
                        "message": f"Found {residual} residual rq2-lab-* scratch project(s). Clean them up before confirming.",
                    },
                    status=409,
                )
            note = str(request.data.get("note") or "").strip()[:256]
            execution.cleanup_verified = True
            execution.cleanup_confirmed_by = request.user
            execution.cleanup_confirmed_at = now
            execution.cleanup_note = note or "Verified no residual rq2-lab-* resources remain."
            execution.save(
                update_fields=["cleanup_verified", "cleanup_confirmed_by", "cleanup_confirmed_at", "cleanup_note"]
            )
            admin_service.record_audit(
                request.user,
                "rq2.execution.confirm_cleanup",
                "ResilienceExecution",
                execution.public_id,
                f"Confirmed cleanup for resilience execution '{execution.variant}'",
                {"note": execution.cleanup_note},
            )
            return Response(render_execution(execution))

        return Response({"code": "not_found", "message": "Unsupported action."}, status=404)

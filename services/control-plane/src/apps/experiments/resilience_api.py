from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.response import Response

from .api import ResearchEndpoint
from .models import ResilienceRun
from .rq2 import MILESTONES, PROTOCOL, aggregates, recovery, utc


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


class ResilienceEndpoint(ResearchEndpoint):
    def get(self, request, run_id=None):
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

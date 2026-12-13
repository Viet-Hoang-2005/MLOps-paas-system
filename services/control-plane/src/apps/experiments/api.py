from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import BenchmarkReport
from .selectors import linked_run


class ResearchAccess(BasePermission):
    def has_permission(self, request, view):
        return request.user.has_perm("experiments.view_benchmarkreport")


class ResultFilters(serializers.Serializer):
    model = serializers.CharField(required=False)
    scenario = serializers.CharField(required=False)
    variant = serializers.CharField(required=False)
    seed = serializers.IntegerField(required=False, min_value=1, max_value=2147483647)
    policy = serializers.CharField(required=False)
    ablation = serializers.CharField(required=False)

    def validate(self, attrs):
        for key, values in self.initial_data.lists():
            if key not in self.fields or len(values) != 1 or not values[0]:
                raise serializers.ValidationError({key: "Expected a single non-empty supported filter."})
        if attrs.get("ablation") == "none":
            attrs["ablation"] = None
        return attrs


def metadata(report):
    return {
        "id": str(report.public_id),
        "name": report.name,
        "source_kind": report.source_kind,
        "version": report.version,
        "checksum": report.checksum,
        "schema_version": report.schema_version,
        "created_at": report.created_at,
        "imported_at": report.imported_at,
        **report.dimensions,
        "seeds_present": report.seeds_present,
        "expected_seeds": report.EXPECTED_SEEDS,
        "missing_seeds": report.missing_seeds,
    }


def cell_result(cell):
    return {**cell.row, "cell_id": str(cell.public_id)}


class ResearchEndpoint(APIView):
    permission_classes = (IsAuthenticated, ResearchAccess)

    def reports(self):
        return BenchmarkReport.objects.filter(owner=self.request.user).defer("missing_cells")


class BenchmarkListEndpoint(ResearchEndpoint):
    def get(self, request):
        return Response([metadata(report) for report in self.reports().order_by("-imported_at", "-pk")])


class BenchmarkResultsEndpoint(ResearchEndpoint):
    def get(self, request, report_id):
        report = get_object_or_404(self.reports(), public_id=report_id)
        query = ResultFilters(data=request.query_params)
        query.is_valid(raise_exception=True)
        filters = query.validated_data
        lookups = {f"row__{key}": value for key, value in filters.items()}
        cells = report.cells.filter(**lookups).only("public_id", "row").order_by("pk")
        blocked = report.blocked.filter(**lookups).order_by("pk")
        seed = lookups.pop("row__seed", None)
        if "row__policy" in lookups:
            lookups["row__comparison"] = lookups.pop("row__policy")
        pairs = report.paired.filter(seed=seed, **lookups).order_by("pk")
        return Response(
            {
                "benchmark": metadata(report),
                "cells": [cell_result(cell) for cell in cells],
                "paired": list(pairs.values_list("row", flat=True)),
                "blocked": list(blocked.values_list("row", flat=True)),
                "filters": filters,
            }
        )


class BenchmarkCellEndpoint(ResearchEndpoint):
    def get(self, request, report_id, cell_id):
        report = get_object_or_404(self.reports(), public_id=report_id)
        cell = get_object_or_404(report.cells, public_id=cell_id)
        run = linked_run(cell, request.user)
        url = f"/api/projects/{run.project.public_id}/ct/maintenance-runs/{run.public_id}/" if run else None
        return Response({"cell": cell_result(cell), "timeline": cell.timeline, "ct_run_url": url})

"""Import only operator-sealed attempts. No upload or mutation endpoint."""

import hashlib
import json
import math
from pathlib import Path
from uuid import UUID

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from rest_framework import serializers

from apps.catalog.models import ModelProject
from apps.experiments.models import ResilienceRun
from apps.experiments.rq2 import GROUPS, MILESTONES, PROTOCOL, REQUIRED, interruption, utc


class Step(serializers.Serializer):
    step = serializers.SlugField(max_length=64)
    at = serializers.CharField(max_length=40)


class Probe(serializers.Serializer):
    at = serializers.CharField(max_length=40)
    ok = serializers.BooleanField()
    version = serializers.CharField(max_length=80, allow_null=True)
    latency_ms = serializers.FloatField(min_value=0)


class Evidence(serializers.Serializer):
    id = serializers.UUIDField(source="public_id")
    project_id = serializers.UUIDField()
    owner_id = serializers.UUIDField()
    scenario = serializers.IntegerField(min_value=1, max_value=5)
    variant = serializers.ChoiceField(choices=list(GROUPS))
    revision = serializers.SlugField(max_length=80)
    seed = serializers.IntegerField(min_value=1, max_value=2147483647)
    warmup = serializers.BooleanField()
    attempt = serializers.IntegerField(min_value=1, max_value=2147483647)
    logical_jobs = serializers.IntegerField(min_value=0, max_value=2147483647)
    outcome = serializers.ChoiceField(choices=["passed", "failed", "timeout"])
    reason = serializers.CharField(max_length=256)
    invariants = serializers.DictField(child=serializers.BooleanField())
    invariant_reasons = serializers.DictField(child=serializers.CharField(max_length=256))
    business_ids = serializers.DictField(child=serializers.UUIDField())
    timeline = Step(many=True, allow_empty=False)
    probes = Probe(many=True)
    log_refs = serializers.ListField(child=serializers.RegexField(r"^[a-zA-Z0-9._/-]{1,180}$"))

    def validate(self, data):
        variant = data["variant"]
        group = GROUPS[variant]
        if group["group"] != data["scenario"]:
            raise ValueError("Wrong fault group.")
        data["business_ids"] = {key: str(value) for key, value in data["business_ids"].items()}
        times = {step["step"]: utc(step["at"]) for step in data["timeline"]}
        if len(times) != len(data["timeline"]) or list(times.values()) != sorted(times.values()):
            raise ValueError("Duplicate or unordered steps.")
        for key in MILESTONES:
            data[f"{key}_at"] = times.get(key)
        measured = variant in group["mttr"]
        if not measured and ("restored" in times or "recovered" in times):
            raise ValueError("Rejection has no recovery clock.")
        for start, end in (("injected", "detected"), ("injected", "restored"), ("restored", "recovered"),
                           ("detected", "recovered")):
            if end in times and (start not in times or times[start] > times[end]):
                raise ValueError("Invalid milestone order.")
        probes = data["probes"]
        if any(not math.isfinite(p["latency_ms"]) for p in probes):
            raise ValueError("Invalid probe latency.")
        data["probe_count"] = len(probes)
        data["probe_errors"] = sum(not p["ok"] for p in probes)
        data["predict_interruption_seconds"] = interruption(probes)
        checks = data["invariants"]
        failed = {key for key, ok in checks.items() if not ok}
        if failed != data["invariant_reasons"].keys():
            raise ValueError("Expected a reason for each failed invariant.")
        if data["outcome"] == "passed":
            if failed or not REQUIRED.issubset(checks) or data["logical_jobs"] > 1 or not data["business_ids"]:
                raise ValueError("Incomplete or unsafe success.")
            if "detected" not in times or (measured and "recovered" not in times):
                raise ValueError("Missing success milestones.")
            end = times.get("recovered", times["detected"])
            if (not probes or data["predict_interruption_seconds"] is None
                    or (times["injected"] - utc(probes[0]["at"])).total_seconds() < PROTOCOL["baseline_seconds"]
                    or (utc(probes[-1]["at"]) - end).total_seconds() < PROTOCOL["followup_seconds"]
                    or (end - times.get("restored", end)).total_seconds() > group["observe_seconds"]
                    or (end - times["injected"]).total_seconds() > group["total_seconds"]):
                raise ValueError("Incomplete probe window or deadline exceeded.")
        return data


@transaction.atomic
def publish(path, checksum, owner):
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 8 * 1024**2:
        raise ValueError("Expected a regular evidence file up to 8 MiB.")
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != checksum:
        raise ValueError("Checksum mismatch.")
    doc = json.loads(raw)
    if not isinstance(doc, dict) or type(doc.get("schema_version")) is not int or doc.pop("schema_version") != 1:
        raise ValueError("Unsupported evidence version.")
    evidence = Evidence(data=doc)
    evidence.is_valid(raise_exception=True)
    data = evidence.validated_data
    project = ModelProject.objects.select_for_update().select_related("owner").get(
        public_id=data.pop("project_id"), is_active=True, deletion_state="active", name__iexact="rq2-resilience",
        owner__public_id=owner, owner__is_active=True, owner__deleted_at=None,
    )
    if data.pop("owner_id") != owner or not project.owner.has_perm("experiments.view_benchmarkreport"):
        raise ValueError("Expected the demo project research owner.")
    run, _ = ResilienceRun.objects.get_or_create(
        public_id=data.pop("public_id"), defaults=dict(data, owner=project.owner, project=project, checksum=checksum)
    )
    if run.owner_id != project.owner_id or run.project_id != project.pk or run.checksum != checksum:
        raise ValueError("Conflicting evidence seal.")
    return run.public_id


class Command(BaseCommand):
    help = "Import a sealed RQ2 JSON attempt."

    def add_arguments(self, parser):
        parser.add_argument("path", type=Path)
        parser.add_argument("--owner", type=UUID, required=True)
        parser.add_argument("--checksum", required=True)

    def handle(self, path, checksum, owner, **options):
        try:
            return str(publish(path, checksum.lower(), owner))
        except (OSError, ValueError, TypeError, serializers.ValidationError, ModelProject.DoesNotExist) as exc:
            raise CommandError(f"Invalid RQ2 evidence: {exc}") from exc

"""Project owner configuration. Only the operator catalog supplies filesystem inputs."""

import csv
import re

from botocore.exceptions import BotoCoreError, ClientError
from django.conf import settings
from django.core.exceptions import ObjectDoesNotExist
from django.db import transaction
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.response import Response

from apps.catalog.datasets import service as datasets
from apps.ct import bootstrap
from apps.ct.api import OwnerEndpoint, idempotency_key
from apps.ct.datasets import provision_recipe
from apps.ct.labeling import digest, project_lock, receipt
from apps.ctconfig import baseline, revisions
from apps.training.resources.local_capacity import capacity
from apps.training.resources.options import CPU_PROFILES
from common.api.exceptions import Conflict, ServiceUnavailable
from ct_statistics import POOLS

SHA = r"^[a-f0-9]{64}$"
INVALID_RESOURCE = (ValueError, KeyError, TypeError, AttributeError, OverflowError, OSError, csv.Error)
PROFILES = ("small", "medium", "large")


class ConfigurationInput(serializers.Serializer):
    expected_version = serializers.IntegerField(min_value=0, max_value=2147483647)
    champion_id = serializers.UUIDField()
    lock_id = serializers.RegexField(SHA)
    bundle_id = serializers.RegexField(SHA)
    snapshot_id = serializers.RegexField(SHA, required=False)
    recipe_id = serializers.RegexField(SHA, required=False)
    training_cpu_profile = serializers.ChoiceField(choices=PROFILES, required=False)
    mode = serializers.ChoiceField(choices=("live", "replay"))
    episode = serializers.RegexField(r"^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,159}$")
    deadline = serializers.CharField(max_length=64)
    seed = serializers.IntegerField(min_value=0, max_value=9007199254740991)
    window_seconds = serializers.IntegerField(min_value=60, max_value=86400)
    grace_seconds = serializers.IntegerField(min_value=0, max_value=3600)
    verify = serializers.IntegerField(min_value=0, max_value=2147483647)
    train = serializers.IntegerField(min_value=0, max_value=2147483647)
    gate = serializers.IntegerField(min_value=0, max_value=2147483647)

    def validate(self, attrs):
        if self.initial_data.keys() - self.fields.keys():
            raise ValidationError("Unexpected configuration fields.")
        if not 0 < sum(attrs[k] for k in POOLS) <= 2147483647:
            raise ValidationError("Set a positive total quota up to 2147483647.")
        if len({"snapshot_id", "recipe_id", "training_cpu_profile"} & attrs.keys()) not in (0, 3):
            raise ValidationError("Select a snapshot, recipe and CPU profile together.")
        try:
            attrs["deadline"] = bootstrap.timestamp(attrs["deadline"]).isoformat()
        except (ValueError, OverflowError):
            raise ValidationError("Provide an ISO 8601 deadline with timezone.") from None
        attrs["champion_id"] = str(attrs["champion_id"])
        return attrs


def profiles():
    if settings.CT_GATE_BACKEND == "docker":
        return {row["id"]: {"vcpu": row["vcpu"], "memory_mb": row["memory_mb"]}
                for row in capacity()["cpu_profiles"]}
    return {name: {"vcpu": cpu, "memory_mb": memory}
            for name, (cpu, memory) in zip(PROFILES, CPU_PROFILES, strict=True)}


def pilot_fields(model, pools):
    return {
        **{k: model[k] for k in (
            "window_size", "audit_k", "m1", "m2", "min_positive_labels", "delta_keep", "delta_harm", "tau_disagree",
        )},
        "train_rows": model["retrain"]["rows"], "gate_rows": model["gate"]["rows"],
        "pool_percent": {k: pools[k] for k in POOLS},
    }


def catalog(project, champion, *, preview):
    if not champion or not settings.CT_CONFIGURATION_CATALOG:
        return
    try:
        entries = bootstrap.read_json(settings.CT_CONFIGURATION_CATALOG)[str(project.public_id)]
    except INVALID_RESOURCE:
        return
    if not isinstance(entries, list):
        return
    for entry in entries:
        try:
            if entry["champion_id"] != str(champion.public_id) or entry["model"] not in ("diabetes-logreg", "baf-mlp"):
                continue
            lock, lock_id, model = bootstrap.verified_pilot(entry)
            pin = model["champion"]
            if not champion.artifacts.filter(kind="calibration", checksum=pin["calibration_sha256"]).exists():
                continue
            if preview:
                bundle, contents, _, _ = bootstrap.verified_bundle(entry["baseline"], model)
            else:
                # Provision verifies the actual bytes again before use.
                bundle = bootstrap.read_json(entry["baseline"])
            public = {
                "model": entry["model"], "lock_id": lock_id, "bundle_id": digest(bundle),
                "calibration_version": pin["calibration_version"], "threshold": pin["decision_threshold"],
                "pilot": pilot_fields(model, lock["pool_percent"]), "automation": None,
            }
        except INVALID_RESOURCE:
            continue
        try:
            if entry["automation_recipe"] and entry["automation_snapshot"] and re.fullmatch(SHA, entry["recipe_id"]):
                if preview:
                    provision_recipe(
                        None, "", entry["automation_snapshot"], entry["automation_recipe"], model, bundle,
                        contents["reference"], recipe_id=entry["recipe_id"],
                    )
                public["automation"] = {"snapshot_id": model["snapshot_id"], "recipe_id": entry["recipe_id"]}
        except INVALID_RESOURCE:
            pass  # A broken automation pair must not prevent observation.
        yield public, entry


def current_policy(project, active):
    if not active:
        return None
    config = active.config
    recipe = config.get("automation_recipe")
    champion = project.versions.filter(pk=config.get("champion_pk")).first()
    return {
        "champion_id": str(champion.public_id) if champion else None,
        **{k: config.get(k) for k in (
            "model", "mode", "episode", "deadline", "seed", "window_seconds", "grace_seconds",
            "calibration_version", "threshold", "training_cpu_profile",
        )},
        "quota": {k: config.get("quota", {}).get(k) for k in POOLS},
        "bundle_id": config.get("baseline_sha256"), "lock_id": config.get("pilot_lock_sha256"),
        "snapshot_id": recipe.get("source_snapshot_id") if recipe else None,
        "recipe_id": digest({k: v["sha256"] for k, v in recipe["files"].items()}) if recipe else None,
        "pilot": pilot_fields(config["pilot_model"], config["pool_percent"]) if config.get("pilot_lock_sha256") else None,
    }


def configuration(project):
    champion = bootstrap.active_champion(project)
    active = project.maintenance_policies.filter(is_active=True).first()
    choices = [public for public, _ in catalog(project, champion, preview=True)]
    missing = []
    if not champion:
        missing.append("champion")
    elif not choices:
        missing.append("catalog")
    if not settings.DRIFT_EXECUTION_WATCH_ENABLED:
        missing.append("drift")
    automation_missing = []
    if not any(item["automation"] for item in choices):
        automation_missing.append("pair")
    if not bootstrap.automation_available():
        automation_missing.append("watchers")
    available = {} if missing or automation_missing else profiles()
    if not missing and not automation_missing and not available:
        automation_missing.append("capacity")
    return {
        "version": active.version if active else 0, "current": current_policy(project, active),
        "champion_id": str(champion.public_id) if champion else None,
        "champion_version": champion.version if champion else None,
        "choices": choices, "profiles": list(available), "missing": missing, "automation_missing": automation_missing,
    }


def activate(project, data):
    champion = bootstrap.active_champion(project)
    active = project.maintenance_policies.filter(is_active=True).first()
    version = active.version if active else 0
    if not champion or str(champion.public_id) != data["champion_id"] or version != data["expected_version"]:
        raise Conflict("The active Champion or policy changed. Reload configuration.")
    if not settings.DRIFT_EXECUTION_WATCH_ENABLED:
        raise ValidationError("CT requires drift observation.")
    if bootstrap.timestamp(data["deadline"]) <= timezone.now():
        raise ValidationError("Episode deadline must be in the future.")
    for choice, entry in catalog(project, champion, preview=False):
        if any(choice[k] != data[k] for k in ("lock_id", "bundle_id")):
            continue
        options = {**data, "project": project.public_id, "model": choice["model"],
                   "baseline": entry["baseline"], "lock": entry["lock"]}
        if "snapshot_id" in data:
            if choice["automation"] != {k: data[k] for k in ("snapshot_id", "recipe_id")}:
                continue
            if not bootstrap.automation_available():
                raise ValidationError("B4 requires execution watchers.")
            resources = profiles().get(data["training_cpu_profile"])
            if not resources:
                raise ValidationError("The selected training profile is unavailable.")
            options.update(training_resources=resources, automation_snapshot=entry["automation_snapshot"],
                           automation_recipe=entry["automation_recipe"])
        try:
            policy = bootstrap.provision(options)
        except bootstrap.EpisodeConflict:
            raise Conflict("This episode already has a different configuration.") from None
        except (BotoCoreError, ClientError, TimeoutError):
            raise ServiceUnavailable("CT storage is unavailable.") from None
        except INVALID_RESOURCE:
            raise ValidationError("CT resource verification failed.") from None
        return {"version": policy.version, "episode": policy.config["episode"]}
    raise ValidationError("Select compatible resources for the active Champion.")


class ConfigurationAccessEndpoint(OwnerEndpoint):
    def get(self, request, project_id):
        project = self.project(request, project_id)
        if project.deletion_state != "active":
            raise NotFound()
        research = False
        if settings.CT_CONFIGURATION_CATALOG:
            try:
                research = isinstance(bootstrap.read_json(settings.CT_CONFIGURATION_CATALOG)[str(project.public_id)], list)
            except INVALID_RESOURCE:
                pass
        scoring = baseline.scoring_allowed(project)
        has_datasets = datasets.enabled(project.owner)
        return Response({
            "datasets": has_datasets, "revisions": revisions.enabled(project),
            "baseline": scoring, "research": research,
            "replay": has_datasets and scoring and project.access_mode == "private",
        })


class ConfigurationEndpoint(OwnerEndpoint):
    def get(self, request, project_id):
        project = self.project(request, project_id)
        if project.deletion_state != "active":
            raise NotFound()
        return Response(configuration(project))

    @transaction.atomic
    def put(self, request, project_id):
        try:
            project = project_lock(self.project(request, project_id).pk)
        except ObjectDoesNotExist:
            raise NotFound() from None
        if not project.is_active or project.deletion_state != "active" or project.owner_id != request.user.pk:
            raise NotFound()
        key = idempotency_key(request)
        serializer = ConfigurationInput(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        return Response(receipt(project.pk, "configuration", key, data, lambda: activate(project, data)))

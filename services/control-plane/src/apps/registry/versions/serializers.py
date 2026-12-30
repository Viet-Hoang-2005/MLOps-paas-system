from rest_framework import serializers

from apps.observability.lifecycle import events_for_aggregate
from apps.observability.models import LifecycleEvent
from apps.registry.models import ModelArtifact, ModelMetric, ModelVersion, RegistryAlias
from apps.training.jobs.models import TrainingJob
from common.display_names import effective_display_name


class ModelArtifactSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)

    class Meta:
        model = ModelArtifact
        fields = ("id", "kind", "name", "uri", "checksum", "size_bytes", "content_type", "metadata", "created_at")


class ModelVersionSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    project_id = serializers.UUIDField(source="project.public_id", read_only=True)
    source_job_id = serializers.SerializerMethodField()
    source_job_display_name = serializers.SerializerMethodField()
    build_id = serializers.SerializerMethodField()
    build_display_name = serializers.SerializerMethodField()
    source_job = serializers.SlugRelatedField(
        slug_field="public_id", queryset=TrainingJob.objects.none(), required=False, allow_null=True, write_only=True
    )
    source_artifact = serializers.FileField(write_only=True, required=False)
    artifacts = ModelArtifactSerializer(many=True, read_only=True)
    metrics = serializers.SerializerMethodField()
    events = serializers.SerializerMethodField()
    supplemental_summaries = serializers.SerializerMethodField()
    ct_lineage = serializers.SerializerMethodField()

    class Meta:
        model = ModelVersion
        fields = (
            "id",
            "project_id",
            "version",
            "source_job",
            "source_job_id",
            "source_job_display_name",
            "build_id",
            "build_display_name",
            "source_artifact",
            "requirements_snapshot",
            "flavor",
            "stage",
            "deployability",
            "deployability_reason",
            "deletion_requested",
            "metrics_summary",
            "params_summary",
            "insights_summary",
            "supplemental_summaries",
            "ct_lineage",
            "artifacts",
            "metrics",
            "events",
            "registered_at",
        )
        read_only_fields = (
            "requirements_snapshot",
            "deployability",
            "deployability_reason",
            "deletion_requested",
            "metrics_summary",
            "params_summary",
            "insights_summary",
            "registered_at",
        )

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get("request")
        project = self.context.get("project")
        if request and project:
            self.fields["source_job"].queryset = TrainingJob.objects.filter(project=project, status="completed")

    def get_metrics(self, instance):
        return ModelMetricSerializer(instance.metrics.all(), many=True).data

    @staticmethod
    def get_supplemental_summaries(instance):
        return {
            artifact.kind: {
                "value": artifact.metadata["summary"],
                "uploaded_by": artifact.metadata.get("uploaded_by"),
                "uploaded_at": artifact.metadata.get("uploaded_at"),
            }
            for artifact in instance.artifacts.all()
            if artifact.metadata.get("provenance") == "supplemental_upload" and "summary" in artifact.metadata
        }

    @staticmethod
    def get_source_job_id(instance):
        return instance.source_job_reference or (instance.source_job.public_id if instance.source_job_id else None)

    @staticmethod
    def get_source_job_display_name(instance):
        if instance.source_job_id and instance.source_job:
            return effective_display_name(
                instance.source_job.display_name,
                instance.source_job.public_id,
                "training",
            )
        return None

    @staticmethod
    def _latest_build(instance):
        prefetched = getattr(instance, "_prefetched_objects_cache", {})
        if "builds" in prefetched:
            builds = list(prefetched["builds"])
            return builds[0] if builds else None
        return instance.builds.order_by("-created_at").first()

    @classmethod
    def get_build_id(cls, instance):
        build = cls._latest_build(instance)
        return str(build.public_id) if build else None

    @classmethod
    def get_build_display_name(cls, instance):
        build = cls._latest_build(instance)
        return (
            effective_display_name(build.display_name, build.public_id, "build")
            if build
            else None
        )

    def get_events(self, instance):
        events_map = self.context.get("events_by_version_id")
        if events_map is not None:
            return RegistryEventSerializer(events_map.get(instance.public_id, []), many=True).data
        return RegistryEventSerializer(
            events_for_aggregate(aggregate_type="model_version", aggregate_id=instance.public_id), many=True
        ).data

    def get_ct_lineage(self, instance):
        runs_map = self.context.get("ct_runs_by_candidate_pk")
        if runs_map is not None:
            run = runs_map.get(instance.pk)
        else:
            run = (
                instance.candidate_maintenance_runs.select_related("expected_champion", "evaluation_gate")
                .order_by("-created_at")
                .first()
            )
        if run is None:
            return None
        try:
            gate = run.evaluation_gate
        except Exception:
            gate = None
        return {
            "run_id": str(run.public_id),
            "run_display_name": effective_display_name(run.display_name, run.public_id, "maintenance"),
            "parent_version_id": str(run.expected_champion.public_id),
            "parent_version": run.expected_champion.version,
            "run_state": run.state,
            "gate_status": gate.status if gate else None,
            "gate_metric_name": (gate.metric_name or None) if gate else None,
            "gate_candidate_value": gate.candidate_value if gate else None,
            "gate_champion_value": gate.champion_value if gate else None,
            "gate_reason": gate.reason if gate else "",
        }


class RegistryAliasSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    version_id = serializers.UUIDField(source="version.public_id", read_only=True)
    version = serializers.SlugRelatedField(
        slug_field="public_id", queryset=ModelVersion.objects.none(), write_only=True
    )

    class Meta:
        model = RegistryAlias
        fields = ("id", "name", "version", "version_id", "updated_at")

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        project = self.context.get("project")
        if project:
            self.fields["version"].queryset = ModelVersion.objects.filter(project=project)


class ModelMetricSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)

    class Meta:
        model = ModelMetric
        fields = ("id", "name", "value", "step", "timestamp", "metadata")


class RegistryEventSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)

    class Meta:
        model = LifecycleEvent
        fields = ("id", "event_type", "from_state", "to_state", "metadata", "created_at")

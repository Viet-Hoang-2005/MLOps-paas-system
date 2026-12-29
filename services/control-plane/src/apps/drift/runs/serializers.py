from rest_framework import serializers

from apps.drift.models import DriftRun
from apps.drift.runs.reports import report_uri_for_run
from common.display_names import DisplayNameField, DisplayNameSerializerMixin, effective_display_name


class DriftRunCreateSerializer(serializers.Serializer):
    display_name = DisplayNameField(allow_empty_as_default=True)


class DriftRunSerializer(DisplayNameSerializerMixin, serializers.ModelSerializer):
    display_name_prefix = "drift"

    id = serializers.UUIDField(source="public_id", read_only=True)
    display_name = serializers.CharField(read_only=True)
    is_default_name = serializers.BooleanField(read_only=True)
    monitor_display_name = serializers.SerializerMethodField()
    report_html_uri = serializers.SerializerMethodField()
    report_json_uri = serializers.SerializerMethodField()
    summary_uri = serializers.SerializerMethodField()
    production_records = serializers.SerializerMethodField()

    def get_monitor_display_name(self, run):
        return effective_display_name(run.monitor.display_name, run.monitor.public_id, "monitor")

    def get_report_html_uri(self, run):
        return report_uri_for_run(run, "report_html_uri")

    def get_report_json_uri(self, run):
        return report_uri_for_run(run, "report_json_uri")

    def get_summary_uri(self, run):
        return report_uri_for_run(run, "summary_uri")

    def get_production_records(self, run):
        if isinstance(run.summary, dict):
            for key in ("production_records", "samples", "production_samples", "records_count"):
                val = run.summary.get(key)
                if val is not None:
                    return val
        try:
            from apps.production.models import PredictionRecord

            return PredictionRecord.objects.filter(
                project=run.monitor.version.project,
                model_version=run.monitor.version,
                created_at__lte=run.created_at,
            ).count()
        except Exception:
            return None

    class Meta:
        model = DriftRun
        fields = (
            "id",
            "display_name",
            "is_default_name",
            "monitor_display_name",
            "status",
            "observation_status",
            "observation_error",
            "execution_deadline_at",
            "runtime_started_at",
            "celery_task_id",
            "external_run_id",
            "current_data_uri",
            "report_html_uri",
            "report_json_uri",
            "summary_uri",
            "production_records",
            "drift_score",
            "has_drift",
            "summary",
            "error_message",
            "started_at",
            "completed_at",
            "created_at",
        )

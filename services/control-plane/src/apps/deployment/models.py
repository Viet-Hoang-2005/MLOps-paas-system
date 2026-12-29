import uuid

from django.db import models


class ExecutionWatch(models.Model):
    execution_deadline_at = models.DateTimeField(null=True, blank=True)
    next_execution_check_at = models.DateTimeField(null=True, blank=True, db_index=True)
    execution_check_token = models.UUIDField(null=True, blank=True, editable=False)
    execution_check_lease_until = models.DateTimeField(null=True, blank=True, editable=False)

    class Meta:
        abstract = True


class Build(ExecutionWatch):
    STATUSES = tuple(
        (value, value.replace("_", " ").title())
        for value in ("pending", "queued", "building", "ready", "failed", "cancelled")
    )
    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    display_name = models.CharField(max_length=128, blank=True, default="")
    project = models.ForeignKey("catalog.ModelProject", on_delete=models.CASCADE, related_name="builds")
    source_job = models.ForeignKey(
        "training.TrainingJob",
        on_delete=models.SET_NULL,
        related_name="builds",
        null=True,
        blank=True,
    )
    source_job_reference = models.UUIDField(null=True, blank=True, db_index=True)
    version = models.ForeignKey(
        "registry.ModelVersion", on_delete=models.CASCADE, related_name="builds", null=True, blank=True
    )
    flavor = models.CharField(max_length=80)
    artifact_format = models.CharField(max_length=20, default="raw")
    requirements_snapshot = models.TextField(blank=True)
    preview_revision = models.PositiveIntegerField(null=True, blank=True)
    source_output_revision = models.PositiveIntegerField(null=True, blank=True)
    registration_status = models.CharField(
        max_length=20,
        default="unregistered",
        choices=tuple((value, value.title()) for value in ("unregistered", "registering", "registered", "failed")),
    )
    registration_error = models.TextField(blank=True)
    deletion_state = models.CharField(
        max_length=20,
        default="active",
        choices=(("active", "Active"), ("deleting", "Deleting"), ("delete_failed", "Delete Failed")),
    )
    deletion_error = models.TextField(blank=True)
    metrics_summary = models.JSONField(default=dict, blank=True)
    params_summary = models.JSONField(default=dict, blank=True)
    insights_summary = models.JSONField(default=dict, blank=True)
    backend = models.CharField(max_length=30, default="docker")
    status = models.CharField(max_length=30, choices=STATUSES, default="pending")
    celery_task_id = models.CharField(max_length=255, blank=True, db_index=True)
    external_build_id = models.CharField(max_length=255, blank=True)
    image_uri = models.CharField(max_length=1024, blank=True)
    image_digest = models.CharField(max_length=255, blank=True)
    package_uri = models.CharField(max_length=1024, blank=True)
    registered_storage_cleanup_due_at = models.DateTimeField(null=True, blank=True, db_index=True, editable=False)
    logs = models.TextField(blank=True)
    error_message = models.TextField(blank=True)
    started_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    execution_completed_at = models.DateTimeField(null=True, blank=True)
    argo_stop_confirmed_at = models.DateTimeField(null=True, blank=True)
    callback_wait_until = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["project", "status"], name="build_project_status_idx")]
        constraints = [
            models.UniqueConstraint(
                fields=["source_job"],
                condition=models.Q(source_job__isnull=False, status__in=("pending", "queued", "building")),
                name="build_active_source_job_unique",
            )
        ]

    def __str__(self):
        return f"Build {self.public_id} ({self.status})"


class BuildInputAsset(models.Model):
    KINDS = (
        ("source_artifact", "Source Artifact"),
        ("source_code", "Source Code"),
        ("reference_data", "Reference Data"),
        ("training_output", "Training Output"),
        ("label_mapping", "Label Mapping"),
        ("metrics", "Metrics"),
        ("params", "Parameters"),
        ("model_insights", "Model Insights"),
        ("feature_importance", "Feature Importance"),
        ("input_schema", "Input Schema"),
        ("transformer", "Transformer"),
        ("calibration", "Calibration"),
    )

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    build = models.ForeignKey(Build, on_delete=models.CASCADE, related_name="input_assets")
    kind = models.CharField(max_length=40, choices=KINDS)
    name = models.CharField(max_length=255)
    s3_uri = models.CharField(max_length=1024, blank=True)
    checksum = models.CharField(max_length=128, blank=True)
    size_bytes = models.PositiveBigIntegerField(default=0)
    content_type = models.CharField(max_length=160, blank=True)
    metadata = models.JSONField(default=dict, blank=True)
    purged_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["build", "kind"], name="build_input_kind_unique")]

    def __str__(self):
        return f"{self.build.public_id}/{self.kind}/{self.name}"


class Deployment(ExecutionWatch):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        DEPLOYING = "deploying", "Deploying"
        SUCCEEDED = "succeeded", "Succeeded"
        FAILED = "failed", "Failed"
        STOPPED = "stopped", "Stopped"
        UNCONFIRMED = "unconfirmed", "Unconfirmed"

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    display_name = models.CharField(max_length=128, blank=True, default="")
    version = models.ForeignKey("registry.ModelVersion", on_delete=models.PROTECT, related_name="deployments")
    build = models.ForeignKey(Build, on_delete=models.PROTECT, related_name="deployments")
    backend = models.CharField(max_length=30, default="docker")
    status = models.CharField(max_length=30, choices=Status.choices, default=Status.PENDING)
    is_staging = models.BooleanField(default=False)
    celery_task_id = models.CharField(max_length=255, blank=True, db_index=True)
    external_deployment_id = models.CharField(max_length=255, blank=True)
    error_message = models.TextField(blank=True)
    deployed_at = models.DateTimeField(null=True, blank=True)
    stopped_at = models.DateTimeField(null=True, blank=True)
    argo_stop_confirmed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.CheckConstraint(
                check=models.Q(status__in=("pending", "deploying", "succeeded", "failed", "stopped", "unconfirmed")),
                name="deployment_status_valid",
            )
        ]

    def __str__(self):
        return f"Deployment {self.public_id} ({self.status})"


class Endpoint(models.Model):
    class HealthStatus(models.TextChoices):
        UNKNOWN = "unknown", "Unknown"
        HEALTHY = "healthy", "Healthy"
        UNHEALTHY = "unhealthy", "Unhealthy"

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    deployment = models.OneToOneField(Deployment, on_delete=models.CASCADE, related_name="endpoint")
    public_url = models.CharField(max_length=1024)
    internal_url = models.CharField(max_length=1024, blank=True)
    runtime_name = models.CharField(max_length=255, blank=True)
    runtime_namespace = models.CharField(max_length=255, blank=True)
    health_status = models.CharField(max_length=30, choices=HealthStatus.choices, default=HealthStatus.UNKNOWN)
    last_checked_at = models.DateTimeField(null=True, blank=True)
    health_check_token = models.UUIDField(null=True, blank=True, editable=False)
    health_check_lease_until = models.DateTimeField(null=True, blank=True, editable=False)
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                check=models.Q(health_status__in=("unknown", "healthy", "unhealthy")),
                name="endpoint_health_valid",
            )
        ]

    def __str__(self):
        return self.public_url

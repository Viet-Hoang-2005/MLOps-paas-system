import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q


class ModelProject(models.Model):
    ACCESS_MODES = (("private", "Private"), ("public", "Public"))
    DELETION_STATES = (
        ("active", "Active"),
        ("deleting", "Deleting"),
        ("deleted", "Deleted"),
        ("delete_failed", "Delete Failed"),
    )

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="model_projects")
    name = models.CharField(max_length=160)
    description = models.TextField(blank=True)
    access_mode = models.CharField(max_length=20, choices=ACCESS_MODES, default="private")
    next_version_number = models.PositiveIntegerField(default=1)
    active_deployment = models.ForeignKey(
        "deployment.Deployment", on_delete=models.SET_NULL, null=True, blank=True, related_name="active_projects"
    )
    is_active = models.BooleanField(default=True)
    deletion_state = models.CharField(max_length=20, choices=DELETION_STATES, default="active")
    deletion_error = models.TextField(blank=True)
    deletion_task_id = models.CharField(max_length=255, blank=True, db_index=True)
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at"]
        # Cleanup can be retried while inactive; finalization removes the row.
        constraints = [
            models.UniqueConstraint(
                fields=["owner", "name"], condition=Q(is_active=True), name="project_owner_active_name_unique"
            )
        ]
        indexes = [models.Index(fields=["owner", "is_active"], name="project_owner_active_idx")]

    def __str__(self):
        return f"{self.name} ({self.public_id})"


class ModelPreview(models.Model):
    """The single editable input draft; builds and versions never read it after snapshotting."""

    project = models.OneToOneField(ModelProject, on_delete=models.CASCADE, related_name="preview")
    flavor = models.CharField(max_length=80, blank=True)
    artifact_format = models.CharField(max_length=20, default="raw")
    requirements_text = models.TextField(blank=True)
    revision = models.PositiveIntegerField(default=1)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"Preview {self.project.public_id} r{self.revision}"


class PreviewAsset(models.Model):
    KINDS = tuple(
        (kind, kind.replace("_", " ").title())
        for kind in (
            "source_artifact",
            "source_code",
            "reference_data",
            "label_mapping",
            "metrics",
            "params",
            "model_insights",
            "feature_importance",
            "input_schema",
            "transformer",
            "calibration",
        )
    )
    preview = models.ForeignKey(ModelPreview, on_delete=models.CASCADE, related_name="assets")
    kind = models.CharField(max_length=40, choices=KINDS)
    name = models.CharField(max_length=255)
    s3_uri = models.CharField(max_length=1024)
    checksum = models.CharField(max_length=128, blank=True)
    size_bytes = models.PositiveBigIntegerField(default=0)
    content_type = models.CharField(max_length=160, blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["preview", "kind"], name="preview_asset_kind_unique")]

    def __str__(self):
        return f"{self.preview_id}/{self.kind}"


class Dataset(models.Model):
    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    project = models.ForeignKey(ModelProject, on_delete=models.CASCADE, related_name="datasets")
    display_name = models.CharField(max_length=128, blank=True, default="")
    version_id = models.UUIDField()
    labels = models.ForeignKey("self", null=True, on_delete=models.RESTRICT, related_name="consumers")
    version = models.PositiveIntegerField(default=1)
    state = models.CharField(max_length=16, default="uploading", db_index=True)
    file_name = models.CharField(max_length=64)
    size_bytes = models.PositiveBigIntegerField()
    sha256 = models.CharField(max_length=64)
    verified = models.BooleanField(default=False)
    document = models.JSONField(default=dict)
    provenance = models.JSONField(default=dict, blank=True)
    input_schema = models.JSONField(default=dict)
    rows = models.PositiveIntegerField(null=True)
    positive_rows = models.PositiveIntegerField(null=True)
    sets = models.JSONField(default=dict)
    snapshot_digest = models.CharField(max_length=64, blank=True)
    labels_key = models.CharField(max_length=256, blank=True)
    labels_sha256 = models.CharField(max_length=64, blank=True)
    error_summary = models.JSONField(default=list)
    errors = models.JSONField(default=list)
    expires_at = models.DateTimeField(null=True, db_index=True)
    validation_started_at = models.DateTimeField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return str(self.public_id)

    @property
    def referenced_by(self):
        return self.references.count() + self.consumers.count()


class DatasetReference(models.Model):
    dataset = models.ForeignKey(Dataset, on_delete=models.RESTRICT, related_name="references")
    kind = models.CharField(max_length=16, choices=(("revision", "Revision"), ("session", "Session")))
    public_id = models.UUIDField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=["dataset", "kind", "public_id"], name="dataset_reference_unique")]

    def __str__(self):
        return f"{self.kind}/{self.public_id}"


class DatasetReceipt(models.Model):
    project = models.ForeignKey(ModelProject, on_delete=models.CASCADE)
    key = models.CharField(max_length=120)
    fingerprint = models.CharField(max_length=64)
    result_id = models.UUIDField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=["project", "key"], name="dataset_request_unique")]

    def __str__(self):
        return str(self.result_id)


class DatasetStagingCleanup(models.Model):
    """Outlive the Project until the last signed PUT has expired."""

    key = models.CharField(max_length=256, unique=True)
    dataset = models.ForeignKey(Dataset, null=True, on_delete=models.SET_NULL)
    owner_id = models.UUIDField(db_index=True)
    size_bytes = models.PositiveBigIntegerField()
    expires_at = models.DateTimeField(db_index=True)

    def __str__(self):
        return self.key

import uuid

from django.db import models
from django.db.models import Q

class ConfigRevision(models.Model):
    """One revision of a Project's CT policy. Published and superseded revisions never change."""

    STATES = ("draft", "validated", "published", "superseded")
    PROVENANCE = ("user_chosen", "pilot_validated")

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    project = models.ForeignKey("catalog.ModelProject", on_delete=models.CASCADE, related_name="config_revisions")
    display_name = models.CharField(max_length=128, blank=True, default="")
    revision = models.PositiveIntegerField()
    # Optimistic lock: every write to a draft and the publish step bump it.
    version = models.PositiveIntegerField(default=1)
    state = models.CharField(max_length=12, choices=[(s, s) for s in STATES], default="draft")
    parent = models.ForeignKey("self", null=True, on_delete=models.SET_NULL, related_name="children")
    document = models.JSONField()
    checksum = models.CharField(max_length=64, blank=True)
    # Who vouches for the values: the account that typed them, or an operator who ran them through a Pilot.
    provenance = models.CharField(max_length=16, choices=[(s, s) for s in PROVENANCE], default="user_chosen")
    pilot_lock_sha256 = models.CharField(max_length=64, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    published_at = models.DateTimeField(null=True)

    class Meta:
        permissions = [("use_self_service", "Can configure CT through the self-service revisions")]
        constraints = [
            models.UniqueConstraint(fields=["project", "revision"], name="ctconfig_revision_number_unique"),
            models.UniqueConstraint(
                fields=["project"], condition=Q(state="published"), name="ctconfig_one_published_per_project"
            ),
        ]

    def __str__(self):
        return f"Revision {self.public_id}"


class BaselineRun(models.Model):
    """Reference and calibration rows of one dataset snapshot, scored through one pinned Version."""

    STATES = ("computing", "ready", "failed")

    # Also the subject of the scoring session, so a retried start finds the same run.
    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    project = models.ForeignKey("catalog.ModelProject", on_delete=models.CASCADE, related_name="baseline_runs")
    display_name = models.CharField(max_length=128, blank=True, default="")
    revision = models.ForeignKey(ConfigRevision, on_delete=models.CASCADE, related_name="baselines")
    version = models.ForeignKey("registry.ModelVersion", on_delete=models.CASCADE, related_name="+")
    dataset_id = models.UUIDField()
    inputs = models.JSONField(default=dict)
    state = models.CharField(max_length=10, choices=[(s, s) for s in STATES], default="computing")
    reason = models.CharField(max_length=64, blank=True)
    lease_token = models.UUIDField(null=True)
    lease_until = models.DateTimeField(null=True)
    invalidated_at = models.DateTimeField(null=True)
    # calibration source, threshold, class mapping, checksums, reference errors, ATC threshold, object URIs.
    result = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["revision", "version"], name="ctconfig_one_baseline_per_pin")]

    def __str__(self):
        return f"Baseline {self.public_id}"

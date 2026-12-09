from django.db import models
from django.db.models import Q

from apps.ct.models.base import PublicModel, VersionReferenceModel


class CTServingPeriod(VersionReferenceModel):
    version_reference_fields = ("champion_id",)

    policy = models.ForeignKey("ct.MaintenancePolicy", on_delete=models.CASCADE, related_name="serving_periods")
    budget = models.ForeignKey("ct.LabelBudget", on_delete=models.PROTECT)
    champion = models.ForeignKey("registry.ModelVersion", on_delete=models.PROTECT)
    starts_at = models.DateTimeField()
    next_start_at = models.DateTimeField()
    ends_at = models.DateTimeField(null=True)
    next_scan_at = models.DateTimeField(null=True, db_index=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["policy"], condition=Q(ends_at__isnull=True), name="ct_one_open_serving_period"
            )
        ]

    def __str__(self):
        return f"CT serving period {self.public_id}"


class CTOutboxEvent(PublicModel):
    project = models.ForeignKey("catalog.ModelProject", on_delete=models.CASCADE, related_name="ct_outbox_events")
    kind = models.CharField(max_length=48)
    aggregate_id = models.UUIDField()
    idempotency_key = models.CharField(max_length=180, unique=True)
    available_at = models.DateTimeField()
    lease_until = models.DateTimeField(null=True)
    lease_token = models.UUIDField(null=True)
    attempts = models.PositiveIntegerField(default=0)
    completed_at = models.DateTimeField(null=True)
    last_error = models.CharField(max_length=100, blank=True)

    class Meta:
        indexes = [
            models.Index(
                fields=["available_at", "id"], condition=Q(completed_at__isnull=True), name="ct_outbox_due_idx"
            )
        ]

    def __str__(self):
        return self.idempotency_key


class CTCommandReceipt(PublicModel):
    project = models.ForeignKey("catalog.ModelProject", on_delete=models.CASCADE, related_name="ct_command_receipts")
    scope = models.CharField(max_length=100)
    key = models.CharField(max_length=120)
    checksum = models.CharField(max_length=64)
    result = models.JSONField()

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["project", "scope", "key"], name="ct_command_scope_key_unique")
        ]

    def __str__(self):
        return f"CT command receipt {self.public_id}"

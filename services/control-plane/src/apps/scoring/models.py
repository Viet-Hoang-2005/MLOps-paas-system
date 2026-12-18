import uuid

from django.db import models

TERMINAL_STATES = ("stopped", "completed", "failed")


class ScoringSession(models.Model):
    """Checkpoint of one pinned-Version scoring run. `cursor` counts samples already committed."""

    SCOPES = ("replay", "baseline")
    STATES = ("ready", "running", "stopping", *TERMINAL_STATES)

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    project = models.ForeignKey("catalog.ModelProject", on_delete=models.CASCADE, related_name="scoring_sessions")
    version = models.ForeignKey("registry.ModelVersion", on_delete=models.CASCADE, related_name="+")
    scope = models.CharField(max_length=16, choices=[(key, key) for key in SCOPES])
    # The Replay session or baseline job that owns this run; the caller's own id, not a foreign key.
    subject_id = models.UUIDField()
    revision_id = models.UUIDField()
    total = models.PositiveIntegerField()
    batch_size = models.PositiveSmallIntegerField(default=500)
    max_concurrency = models.PositiveSmallIntegerField(default=4)
    cursor = models.PositiveIntegerField(default=0)
    state = models.CharField(max_length=16, choices=[(key, key) for key in STATES], default="ready")
    stop_reason = models.CharField(max_length=32, blank=True)
    lease_token = models.UUIDField(null=True)
    lease_expires_at = models.DateTimeField(null=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    # Null means the session predates dispatch counting.
    batch_dispatches = models.PositiveBigIntegerField(null=True, default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        permissions = [("run_scoring", "Can run pinned Version scoring")]
        constraints = [
            models.UniqueConstraint(fields=["scope", "subject_id"], name="scoring_one_session_per_subject"),
            models.CheckConstraint(condition=models.Q(cursor__lte=models.F("total")), name="scoring_cursor_bound"),
        ]

    def __str__(self):
        return f"Scoring {self.public_id}"


class ScoredSample(models.Model):
    """The one logical prediction of a sample inside a session. Features stay with the caller's source."""

    session = models.ForeignKey(ScoringSession, on_delete=models.CASCADE, related_name="samples")
    sample_key = models.CharField(max_length=128)
    ordinal = models.PositiveIntegerField()
    prediction_id = models.UUIDField(unique=True)
    ok = models.BooleanField()
    prediction = models.JSONField(null=True)
    confidence = models.FloatField(null=True)
    positive_class_probability = models.FloatField(null=True)
    decision_threshold = models.FloatField(null=True)
    calibration_version = models.CharField(max_length=80, blank=True)
    class_mapping = models.JSONField(default=dict)
    error_code = models.CharField(max_length=32, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["session", "sample_key"], name="scoring_one_prediction_per_sample"),
            models.UniqueConstraint(fields=["session", "ordinal"], name="scoring_one_prediction_per_ordinal"),
        ]

    def __str__(self):
        return str(self.prediction_id)

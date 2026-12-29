import uuid

from django.conf import settings
from django.db import models


class ReplayPlan(models.Model):
    name = models.SlugField(max_length=64, unique=True)
    replay_enabled = models.BooleanField(default=True)
    live_ct_enabled = models.BooleanField(default=True)
    candidate_enabled = models.BooleanField(default=False)
    max_windows = models.PositiveIntegerField(null=True, blank=True)
    max_predictions = models.PositiveIntegerField(null=True, blank=True)
    max_candidate_vcpu_seconds = models.PositiveBigIntegerField(null=True, blank=True)
    max_matrix_cells = models.PositiveIntegerField(null=True, blank=True)

    def __str__(self):
        return self.name


class ReplayPlanAssignment(models.Model):
    account = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    plan = models.ForeignKey(ReplayPlan, on_delete=models.PROTECT)

    def __str__(self):
        return f"{self.account_id}: {self.plan_id}"


class ResilienceRun(models.Model):
    """One immutable seal. The importer enforces unique timeline steps inside it."""

    public_id = models.UUIDField(unique=True)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    project = models.ForeignKey("catalog.ModelProject", on_delete=models.CASCADE)
    checksum = models.CharField(max_length=64, unique=True)
    scenario = models.PositiveSmallIntegerField()
    variant = models.CharField(max_length=48)
    seed = models.PositiveIntegerField()
    revision = models.CharField(max_length=80)
    warmup = models.BooleanField()
    attempt = models.PositiveIntegerField()
    logical_jobs = models.PositiveIntegerField()
    outcome = models.CharField(max_length=12)
    reason = models.CharField(max_length=256)
    injected_at = models.DateTimeField(null=True, db_index=True)
    detected_at = models.DateTimeField(null=True)
    restored_at = models.DateTimeField(null=True)
    recovered_at = models.DateTimeField(null=True)
    invariants = models.JSONField()
    invariant_reasons = models.JSONField()
    business_ids = models.JSONField()
    timeline = models.JSONField()
    log_refs = models.JSONField()
    probes = models.JSONField()
    probe_count = models.PositiveIntegerField()
    probe_errors = models.PositiveIntegerField()
    predict_interruption_seconds = models.FloatField(null=True)
    imported_at = models.DateTimeField(auto_now_add=True)


class BenchmarkReport(models.Model):
    SOURCES = ("fixture", "pilot", "benchmark", "real_pipeline")
    EXPECTED_SEEDS = (2101, 2102, 2103)

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    name = models.CharField(max_length=160)
    source_kind = models.CharField(max_length=16, choices=[(key, key) for key in SOURCES])
    scope = models.CharField(max_length=16)
    version = models.PositiveIntegerField()
    schema_version = models.PositiveIntegerField()
    checksum = models.CharField(max_length=64)
    design_sha256 = models.CharField(max_length=64)
    dimensions = models.JSONField()
    seeds_present = models.JSONField()
    expected_seeds = models.JSONField(default=list)
    missing_cells = models.JSONField()
    created_at = models.DateTimeField(auto_now_add=True)
    imported_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["owner", "checksum"], name="benchmark_owner_checksum"),
            models.UniqueConstraint(fields=["owner", "name", "version"], name="benchmark_owner_version"),
        ]

    def __str__(self):
        return f"{self.name} v{self.version}"

    @property
    def report_seeds(self):
        return self.expected_seeds or self.EXPECTED_SEEDS

    @property
    def missing_seeds(self):
        return sorted(set(self.report_seeds) - set(self.seeds_present))


class BenchmarkCell(models.Model):
    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    report = models.ForeignKey(BenchmarkReport, on_delete=models.CASCADE, related_name="cells")
    row = models.JSONField()
    timeline = models.JSONField()
    ct_run_id = models.UUIDField(null=True)

    def __str__(self):
        return str(self.public_id)


class BlockedCell(models.Model):
    report = models.ForeignKey(BenchmarkReport, on_delete=models.CASCADE, related_name="blocked")
    row = models.JSONField()

    def __str__(self):
        return self.row["episode"]


class PairedRow(models.Model):
    report = models.ForeignKey(BenchmarkReport, on_delete=models.CASCADE, related_name="paired")
    seed = models.PositiveIntegerField(null=True)
    row = models.JSONField()

    def __str__(self):
        return self.row["metric"]


REPLAY_TERMINAL = ("stopped", "completed", "failed")


class ReplayScenario(models.Model):
    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    project = models.ForeignKey("catalog.ModelProject", on_delete=models.CASCADE, related_name="replay_scenarios")
    display_name = models.CharField(max_length=128, blank=True, default="")
    checksum = models.CharField(max_length=64)
    manifest = models.JSONField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=["project", "checksum"], name="replay_scenario_project_checksum")]

    def __str__(self):
        return str(self.public_id)


class ReplaySession(models.Model):
    STATES = ("ready", "running", "pausing", "paused", "stopping", *REPLAY_TERMINAL)
    MODES = ("step", "continuous")

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    project = models.ForeignKey("catalog.ModelProject", on_delete=models.CASCADE, related_name="replay_sessions")
    display_name = models.CharField(max_length=128, blank=True, default="")
    policy = models.ForeignKey("ct.MaintenancePolicy", on_delete=models.CASCADE)
    policy_version = models.PositiveIntegerField()
    config_digest = models.CharField(max_length=64)
    budget = models.ForeignKey("ct.LabelBudget", on_delete=models.CASCADE)
    episode_key = models.CharField(max_length=160)
    bundle_id = models.CharField(max_length=255)
    checksum = models.CharField(max_length=64)
    model = models.CharField(max_length=160)
    scenario = models.CharField(max_length=160)
    variant = models.CharField(max_length=160)
    source_kind = models.CharField(max_length=64)
    seed = models.BigIntegerField()
    total_windows = models.PositiveIntegerField()
    mode = models.CharField(max_length=16, choices=[(key, key) for key in MODES])
    state = models.CharField(max_length=16, choices=[(key, key) for key in STATES], default="ready")
    version = models.PositiveBigIntegerField(default=1)
    cursor = models.PositiveIntegerField(default=0)
    pause_after_window = models.BooleanField(default=False)
    windows = models.ManyToManyField("ct.EvidenceWindow", related_name="replay_sessions")
    current_window = models.ForeignKey("ct.EvidenceWindow", on_delete=models.SET_NULL, null=True, related_name="+")
    latest_window_id = models.UUIDField(null=True)
    run_id = models.UUIDField(null=True)
    wait_reason = models.CharField(max_length=160, blank=True)
    error = models.CharField(max_length=160, blank=True)
    deadline_at = models.DateTimeField(null=True)
    feedback_until = models.DateTimeField(null=True)
    scenario_input = models.ForeignKey(ReplayScenario, on_delete=models.CASCADE, null=True)
    label_pin = models.JSONField(null=True)
    rerun_of_session_id = models.UUIDField(null=True)
    run_number = models.PositiveIntegerField(default=1)
    next_window_at = models.DateTimeField(null=True)
    checked_at = models.DateTimeField(auto_now=True)

    class Meta:
        permissions = [("control_replay", "Can control demo replay sessions")]
        constraints = [
            models.UniqueConstraint(
                fields=["project"], condition=~models.Q(state__in=REPLAY_TERMINAL), name="one_active_replay_per_project"
            ),
            models.CheckConstraint(condition=models.Q(cursor__lte=models.F("total_windows")), name="replay_cursor_bound"),
        ]

    def __str__(self):
        return f"Replay {self.public_id}"


MATRIX_TERMINAL = ("stopped", "completed", "failed")


class ReplayMatrix(models.Model):
    STATES = ("ready", "running", "pausing", "paused", "stopping", *MATRIX_TERMINAL)

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    project = models.ForeignKey("catalog.ModelProject", on_delete=models.CASCADE, related_name="replay_matrices")
    display_name = models.CharField(max_length=128, blank=True, default="")
    title = models.CharField(max_length=160)
    description = models.TextField(blank=True, default="")
    state = models.CharField(max_length=16, choices=[(key, key) for key in STATES], default="ready")
    version = models.PositiveBigIntegerField(default=1)
    baseline_policy_revision_id = models.UUIDField()
    spec = models.JSONField(default=dict)
    checksum = models.CharField(max_length=64)
    error = models.CharField(max_length=200, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    started_at = models.DateTimeField(null=True, blank=True)
    finished_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["project"],
                condition=~models.Q(state__in=MATRIX_TERMINAL),
                name="one_active_matrix_per_project",
            ),
        ]

    def __str__(self):
        return f"Matrix {self.public_id}"


class ReplayMatrixCell(models.Model):
    STATES = ("queued", "running", "completed", "failed", "stopped")

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    matrix = models.ForeignKey(ReplayMatrix, on_delete=models.CASCADE, related_name="cells")
    ordinal = models.PositiveIntegerField()
    policy_revision_id = models.UUIDField()
    policy_title = models.CharField(max_length=160)
    policy_revision_number = models.PositiveIntegerField()
    scenario_key = models.CharField(max_length=64)
    scenario_title = models.CharField(max_length=160)
    seed = models.BigIntegerField()
    scenario_input = models.ForeignKey(ReplayScenario, on_delete=models.PROTECT, related_name="matrix_cells")
    session = models.ForeignKey(
        ReplaySession, on_delete=models.SET_NULL, null=True, blank=True, related_name="matrix_cells"
    )
    state = models.CharField(max_length=16, choices=[(key, key) for key in STATES], default="queued")
    error = models.CharField(max_length=200, blank=True, default="")
    summary = models.JSONField(default=dict, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["matrix", "policy_revision_id", "scenario_key", "seed"],
                name="unique_matrix_policy_scenario_seed",
            ),
        ]
        ordering = ["ordinal", "pk"]

    def __str__(self):
        return f"MatrixCell {self.matrix_id}:{self.ordinal}"


class PlatformRetentionPolicy(models.Model):
    key = models.SlugField(max_length=32, unique=True, default="default")
    replay_session_retention_days = models.PositiveIntegerField(default=90)
    matrix_retention_days = models.PositiveIntegerField(default=90)
    abandoned_upload_retention_hours = models.PositiveIntegerField(default=24)
    audit_log_retention_days = models.PositiveIntegerField(default=365)
    last_cleanup_at = models.DateTimeField(null=True, blank=True)
    last_cleanup_summary = models.JSONField(default=dict, blank=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"RetentionPolicy({self.key})"


class AdminAuditLog(models.Model):
    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="admin_audit_logs"
    )
    actor_email = models.CharField(max_length=254, blank=True, default="")
    action = models.CharField(max_length=64, db_index=True)
    target_type = models.CharField(max_length=48, db_index=True)
    target_id = models.CharField(max_length=128, blank=True, default="")
    summary = models.CharField(max_length=256)
    details = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-pk"]

    def __str__(self):
        return f"{self.action} ({self.target_type}:{self.target_id})"


RESILIENCE_EXEC_TERMINAL = ("completed", "failed", "stopped")


class ResilienceExecution(models.Model):
    STATES = ("queued", "running", "stopping", *RESILIENCE_EXEC_TERMINAL)

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    operator = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="resilience_executions"
    )
    project = models.ForeignKey(
        "catalog.ModelProject", on_delete=models.CASCADE, related_name="resilience_executions"
    )
    variant = models.CharField(max_length=48)
    seed = models.PositiveIntegerField(default=1)
    revision = models.CharField(max_length=80)
    warmup = models.BooleanField(default=False)
    state = models.CharField(max_length=16, choices=[(s, s) for s in STATES], default="queued")
    stop_requested = models.BooleanField(default=False)
    stop_requested_at = models.DateTimeField(null=True, blank=True)
    cleanup_verified = models.BooleanField(default=False)
    cleanup_confirmed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    cleanup_confirmed_at = models.DateTimeField(null=True, blank=True)
    cleanup_note = models.CharField(max_length=256, blank=True, default="")
    result_run = models.ForeignKey(
        ResilienceRun, on_delete=models.SET_NULL, null=True, blank=True, related_name="executions"
    )
    error = models.CharField(max_length=256, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    started_at = models.DateTimeField(null=True, blank=True)
    finished_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        permissions = [("run_resilience", "Can execute isolated RQ2 resilience scenarios")]
        constraints = [
            models.UniqueConstraint(
                fields=["project"],
                condition=~models.Q(state__in=RESILIENCE_EXEC_TERMINAL),
                name="one_active_resilience_execution_per_project",
            ),
        ]
        ordering = ["-created_at", "-pk"]

    def __str__(self):
        return f"ResilienceExecution {self.public_id} ({self.variant})"

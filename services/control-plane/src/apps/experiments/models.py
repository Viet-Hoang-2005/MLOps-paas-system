import uuid

from django.conf import settings
from django.db import models


class ReplayPlan(models.Model):
    name = models.SlugField(max_length=64, unique=True)
    replay_enabled = models.BooleanField(default=True)
    max_windows = models.PositiveIntegerField(null=True, blank=True)
    max_predictions = models.PositiveIntegerField(null=True, blank=True)
    max_candidate_vcpu_seconds = models.PositiveBigIntegerField(null=True, blank=True)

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

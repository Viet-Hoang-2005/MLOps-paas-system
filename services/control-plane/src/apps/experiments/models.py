import uuid

from django.conf import settings
from django.db import models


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
    def missing_seeds(self):
        return sorted(set(self.EXPECTED_SEEDS) - set(self.seeds_present))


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

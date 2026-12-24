import time
from typing import cast

from celery.signals import task_postrun, task_prerun
from prometheus_client import Counter, Histogram

from infrastructure.redis import redis_client

API_REQUESTS = Counter(
    "control_plane_api_requests_total",
    "Control-plane HTTP requests.",
    ("method", "route", "status"),
)
API_DURATION = Histogram(
    "control_plane_api_request_duration_seconds",
    "Control-plane HTTP request duration.",
    ("method", "route"),
)
CELERY_TASKS = Counter(
    "control_plane_celery_tasks_total",
    "Control-plane Celery task outcomes.",
    ("task", "status"),
)
CELERY_DURATION = Histogram(
    "control_plane_celery_task_duration_seconds",
    "Control-plane Celery task duration.",
    ("task",),
)


@task_prerun.connect
def record_task_start(task_id=None, task=None, **kwargs):
    if task is not None:
        task.request._metrics_started_at = time.monotonic()


@task_postrun.connect
def record_task_complete(task_id=None, task=None, state=None, **kwargs):
    if task is None:
        return
    name = task.name or "unknown"
    started_at = getattr(task.request, "_metrics_started_at", None)
    if started_at is not None:
        duration = time.monotonic() - started_at
        CELERY_DURATION.labels(task=name).observe(duration)
    else:
        duration = 0
    status = (state or "unknown").lower()
    CELERY_TASKS.labels(task=name, status=status).inc()
    try:
        redis = redis_client()
        redis.hincrby("metrics:celery:tasks", f"{name}|{status}", 1)
        redis.hincrbyfloat("metrics:celery:duration_seconds", name, duration)
        redis.hincrby("metrics:celery:duration_count", name, 1)
    except Exception:
        pass


def shared_celery_metrics():
    try:
        redis = redis_client()
        broker = redis_client(db=3)
        task_totals = cast(dict[bytes, bytes], redis.hgetall("metrics:celery:tasks"))
        duration_totals = cast(dict[bytes, bytes], redis.hgetall("metrics:celery:duration_seconds"))
        duration_counts = cast(dict[bytes, bytes], redis.hgetall("metrics:celery:duration_count"))
        lines = [
            "# TYPE control_plane_celery_queue_depth gauge",
            f"control_plane_celery_queue_depth {broker.llen('celery')}",
        ]
        lines.append("# TYPE control_plane_celery_shared_tasks_total counter")
        for raw_key, raw_value in task_totals.items():
            task_name, status = raw_key.decode().rsplit("|", 1)
            lines.append(
                f'control_plane_celery_shared_tasks_total{{task="{task_name}",status="{status}"}} {raw_value.decode()}'
            )
        lines.append("# TYPE control_plane_celery_shared_duration_seconds_total counter")
        for raw_name, raw_value in duration_totals.items():
            task_name = raw_name.decode()
            lines.append(
                f'control_plane_celery_shared_duration_seconds_total{{task="{task_name}"}} {raw_value.decode()}'
            )
            count = duration_counts.get(raw_name, b"0").decode()
            lines.append(f'control_plane_celery_shared_duration_seconds_count{{task="{task_name}"}} {count}')
        return ("\n".join(lines) + "\n").encode()
    except Exception:
        return b""


MTTR_BUCKETS = (1, 2, 5, 10, 30, 60, 120, 300, 600, 1800, 3600)


class DurableCTCollector:
    """CT and resilience series derived from durable rows at scrape time.

    Every replica reads the same rows, so Prometheus can combine replicas with max().
    Labels are bounded enums; run, project and sample ids are never labels.
    """

    def collect(self):
        from django.db.models import Count, F, Sum
        from prometheus_client.core import CounterMetricFamily, GaugeMetricFamily, HistogramMetricFamily

        from apps.ct.models import EvaluationGate, LabelBudget, LabelRequest, MaintenanceDecision, MaintenanceRun
        from apps.experiments.models import ResilienceRun
        from apps.experiments.rq2 import recovery

        def by(model, field, names, name, doc, label):
            seen = dict(model.objects.values_list(field).annotate(n=Count("pk")))
            family = GaugeMetricFamily(name, doc, labels=[label])
            for key in names:
                family.add_metric([key], seen.get(key, 0))
            return family

        budgets = LabelBudget.objects.filter(status="open")
        family = GaugeMetricFamily("ct_budget_remaining", "Unreserved label budget.", labels=["pool"])
        for pool in ("verify", "train", "gate"):
            total = budgets.aggregate(
                v=Sum(F(f"{pool}_quota") - F(f"{pool}_held") - F(f"{pool}_used"))
            )["v"]
            family.add_metric([pool], total or 0)
        yield family
        yield by(MaintenanceRun, "state", [s for s, _ in MaintenanceRun.STATES],
                 "ct_maintenance_run_state", "Maintenance runs by state.", "state")
        yield by(LabelRequest, "status", [s for s, _ in LabelRequest.STATUSES],
                 "ct_label_requests", "Label requests by state.", "state")
        for name, doc, model, field, names, label in (
            ("ct_decisions", "Maintenance decisions.", MaintenanceDecision, "action",
             ("keep", "hold", "request_labels", "retrain"), "decision"),
            ("ct_gate_evaluations", "Finished evaluation gates.", EvaluationGate, "status",
             ("pass", "fail", "hold", "error"), "verdict"),
        ):
            seen = dict(model.objects.values_list(field).annotate(n=Count("pk")))
            counter = CounterMetricFamily(name, doc, labels=[label])
            for key in names:
                counter.add_metric([key], seen.get(key, 0))
            yield counter

        runs = list(ResilienceRun.objects.filter(warmup=False).only(
            "scenario", "variant", "outcome", "restored_at", "recovered_at", "probe_count", "probe_errors"))
        samples = {}
        for run in runs:
            value = recovery(run)
            if value is not None:
                samples.setdefault((str(run.scenario), run.variant), []).append(value)
        histogram = HistogramMetricFamily("ct_recovery_mttr_seconds", "Resilience recovery time.", labels=["scenario", "variant"])
        for labels, values in sorted(samples.items()):
            buckets = [(str(b), sum(v <= b for v in values)) for b in MTTR_BUCKETS]
            histogram.add_metric(list(labels), buckets + [("+Inf", len(values))], sum(values))
        yield histogram
        probes = CounterMetricFamily("ct_predict_probes", "Predict probes in sealed resilience runs.", labels=["result"])
        total, errors = sum(r.probe_count for r in runs), sum(r.probe_errors for r in runs)
        probes.add_metric(["success"], total - errors)
        probes.add_metric(["error"], errors)
        yield probes


def ct_metrics():
    from prometheus_client import CollectorRegistry, generate_latest

    try:
        registry = CollectorRegistry()
        registry.register(DurableCTCollector())
        return generate_latest(registry)
    except Exception:
        return b""

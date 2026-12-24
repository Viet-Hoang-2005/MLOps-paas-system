import time
from datetime import timedelta
from uuid import uuid4

import pytest
from django.contrib.auth.models import Permission
from django.core.management import call_command, CommandError
from django.utils import timezone

from apps.catalog.models import ModelProject
from apps.experiments import resilience_lab, rq2
from apps.experiments.management.commands.import_resilience import publish
from apps.experiments.models import ResilienceRun
from apps.experiments.resilience_runner import Attempt, Interrupted, seal

pytestmark = pytest.mark.django_db


@pytest.fixture
def demo(django_user_model, monkeypatch, settings):
    settings.CT_ENABLED = True
    for key, value in (("baseline_seconds", .3), ("followup_seconds", .3)):
        monkeypatch.setitem(rq2.PROTOCOL, key, value)
    owner = django_user_model.objects.create_user("runner@example.com", "x")
    owner.user_permissions.add(Permission.objects.get(codename="view_benchmarkreport"))
    return owner, ModelProject.objects.create(owner=owner, name="RQ2-Resilience")


def attempt(demo, variant="quota-burst", **kw):
    owner, project = demo
    kw.setdefault("tick", .05)
    return Attempt(project=project, owner=owner, variant=variant, seed=7, revision="t", **kw)


def passing(a):
    a.mark("injected")
    a.mark("detected")
    a.mark("restored")
    time.sleep(.1)
    a.mark("recovered")
    for key in rq2.REQUIRED:
        a.check(key, True)
    a.business_ids["window_id"] = uuid4()


def test_sealed_attempt_imports_once_with_measured_times(demo, tmp_path):
    owner, _ = demo
    a = attempt(demo, probe=lambda: "1")
    document = a.run(passing)
    assert document["outcome"] == "passed" and document["invariants"]["cleanup"]
    path, checksum = seal(document, tmp_path)
    assert publish(path, checksum, owner.public_id) == publish(path, checksum, owner.public_id)
    row = ResilienceRun.objects.get()
    assert .1 <= rq2.recovery(row) < .5
    # The same case has the same id, so a re-run cannot add a second row.
    again = attempt(demo, probe=lambda: "1").run(passing)
    assert again["id"] == document["id"]
    path, checksum = seal(again, tmp_path)
    with pytest.raises(ValueError):
        publish(path, checksum, owner.public_id)
    assert ResilienceRun.objects.count() == 1


def test_interruption_runs_every_undo_and_is_recorded(demo):
    undone = []

    def scenario(a):
        a.mark("injected")
        a.undo(lambda: undone.append("first"))
        a.undo(lambda: undone.append("second"))
        raise Interrupted(15)

    document = attempt(demo).run(scenario)
    assert undone == ["second", "first"]
    assert (document["outcome"], document["reason"]) == ("failed", "interrupted")
    assert document["invariants"]["cleanup"] is True
    assert [s["step"] for s in document["timeline"]] == ["started", "injected"]


def test_failed_undo_marks_cleanup_and_still_runs_the_rest(demo):
    undone = []

    def scenario(a):
        a.undo(lambda: undone.append("kept"))
        a.undo(lambda: 1 / 0)
        passing(a)

    document = attempt(demo).run(scenario)
    assert undone == ["kept"]
    assert document["outcome"] == "failed" and document["invariants"]["cleanup"] is False
    assert "ZeroDivisionError" in document["invariant_reasons"]["cleanup"]


def test_timeout_is_kept_and_has_no_recovery(demo, tmp_path):
    owner, _ = demo

    def scenario(a):
        a.mark("injected")
        a.wait_until(lambda: False, .2, .05)

    document = attempt(demo).run(scenario)
    assert document["outcome"] == "timeout"
    path, checksum = seal(document, tmp_path)
    publish(path, checksum, owner.public_id)
    assert rq2.recovery(ResilienceRun.objects.get()) is None


def test_rejection_case_has_no_recovery_clock(demo):
    def scenario(a):
        a.mark("injected")
        a.mark("detected")
        for key in rq2.REQUIRED:
            a.check(key, True)
        a.business_ids["window_id"] = uuid4()

    document = attempt(demo, variant="expired").run(scenario)
    assert document["outcome"] == "passed"
    assert {s["step"] for s in document["timeline"]} == {"started", "injected", "detected"}


def test_missing_invariant_or_violation_cannot_pass(demo):
    assert attempt(demo).run(lambda a: a.mark("injected"))["outcome"] == "failed"

    def violated(a):
        passing(a)
        a.check("budget", False, "held beyond quota")

    document = attempt(demo).run(violated)
    assert document["outcome"] == "failed" and document["invariant_reasons"] == {"budget": "held beyond quota"}


def test_catalog_defines_every_locked_variant():
    for variant, group in rq2.GROUPS.items():
        definition = rq2.PROTOCOL["variants"][variant]
        keys = {"fault", "detected", "restored", "recovered"} if variant in group["mttr"] else {"fault", "detected", "na"}
        assert keys <= set(definition)
    assert {g["group"] for v, g in rq2.GROUPS.items() if v in rq2.PROTOCOL["variants"] and "restored" in rq2.PROTOCOL["variants"][v]} == {1, 2, 3, 4, 5}


SEQUENTIAL = ["duplicate-reserve", "duplicate-feedback", "payload-conflict", "duplicate-callback", "reordered-callback",
              "checksum-mismatch", "gate-rejected", "champion-superseded", "object-unavailable", "gate-timeout",
              "missing-callback", "training-timeout", "build-timeout"]


@pytest.mark.parametrize("variant", SEQUENTIAL)
def test_lab_cases_hold_every_invariant(demo, variant):
    setup, scenario, _ = resilience_lab.drive(variant)
    document = attempt(demo, variant=variant).run(scenario, setup)
    assert document["invariants"]["cleanup"], document["invariant_reasons"]["cleanup"]
    assert document["outcome"] == "passed", document["reason"]
    assert all(document["invariants"].values()) and document["logical_jobs"] <= 1
    assert not ModelProject.objects.filter(name__startswith="rq2-lab").exists()


def test_budget_overrun_is_reported_as_violation(demo, monkeypatch):
    # The database check constraints already refuse an overrun, so simulate a ledger that reports one.
    monkeypatch.setattr(resilience_lab.Env, "budget_ok", lambda self: False)

    def scenario(a):
        resilience_lab.Env(a).verify()

    document = attempt(demo).run(scenario)
    assert document["invariants"].get("budget") is False, document["reason"]
    assert document["outcome"] == "failed"


def test_lab_runs_are_refused_without_the_lab_flag(demo, monkeypatch):
    monkeypatch.delenv("RQ2_LAB", raising=False)
    with pytest.raises(CommandError, match="RQ2_LAB"):
        call_command("run_resilience", "--variant", "expired")
    out = call_command("run_resilience", "--list")
    assert out is None


def test_ct_series_are_bounded_and_read_from_durable_rows(demo, client):
    from apps.ct.models import LabelBudget

    owner, project = demo
    LabelBudget.objects.create(
        project=project, episode_key="e", total_quota=9, verify_quota=5, train_quota=2, gate_quota=2,
        verify_held=1, verify_used=2, deadline_at=timezone.now() + timedelta(hours=1),
    )
    first = client.get("/health/metrics").content.decode()
    assert 'ct_budget_remaining{pool="verify"} 2.0' in first
    assert 'ct_budget_remaining{pool="train"} 2.0' in first
    for line in ('ct_decisions_total{decision="retrain"} 0.0', 'ct_gate_evaluations_total{verdict="error"} 0.0',
                 'ct_maintenance_run_state{state="rolled_back"} 0.0', 'ct_label_requests{state="expired"} 0.0'):
        assert line in first
    assert client.get("/health/metrics").content.decode().count("ct_budget_remaining{") == 3
    ours = "\n".join(line for line in first.splitlines() if line.startswith("ct_"))
    assert not any(token in ours for token in (str(project.public_id), "run_id", "request_id"))


@pytest.mark.parametrize("variant", ["worker-after-outbox", "worker-before-callback"])
def test_worker_death_redelivers_once(demo, monkeypatch, variant):
    monkeypatch.setattr("apps.ct.tasks.LEASE_SECONDS", .3)
    setup, scenario, _ = resilience_lab.drive(variant)
    document = attempt(demo, variant=variant).run(scenario, setup)
    assert document["outcome"] == "passed", document["reason"]
    assert {"injected", "detected", "restored", "recovered"} <= {s["step"] for s in document["timeline"]}


class FakeCluster:
    """Stands in for the Kubernetes API: records every scale and answers readiness at once."""

    def __init__(self, project, replicas=0):
        self.project, self.calls, self._replicas = project, [], replicas

    def replicas(self):
        return self._replicas

    def ready(self):
        return self._replicas

    def scale(self, n):
        self.calls.append(n)
        self._replicas = n


def test_worker_death_kills_and_replaces_the_test_worker(demo, monkeypatch, settings):
    settings.CELERY_TASK_ALWAYS_EAGER = True
    monkeypatch.setattr("apps.ct.tasks.LEASE_SECONDS", .3)
    clusters = []
    setup, scenario, _ = resilience_lab.drive("worker-after-outbox", lambda p: clusters.append(FakeCluster(p)) or clusters[0])
    document = attempt(demo, variant="worker-after-outbox").run(scenario, setup)
    assert document["outcome"] == "passed", document["reason"]
    assert clusters[0].calls == [1, 0, 1, 0]  # up, killed, replaced, then back to the original zero
    assert clusters[0].project.name.startswith("rq2-lab-")


def test_interrupt_returns_the_test_worker_to_its_original_size(demo, monkeypatch):
    monkeypatch.setattr("apps.ct.tasks.LEASE_SECONDS", .3)

    class Dying(FakeCluster):
        def ready(self):
            if len(self.calls) == 3:  # the replacement worker is being started
                raise Interrupted(15)
            return super().ready()

    clusters = []
    setup, scenario, _ = resilience_lab.drive("worker-before-callback", lambda p: clusters.append(Dying(p)) or clusters[0])
    document = attempt(demo, variant="worker-before-callback").run(scenario, setup)
    assert document["reason"] == "interrupted" and document["invariants"]["cleanup"]
    assert clusters[0].replicas() == 0


def test_scan_cannot_lease_the_seal_event_before_the_runner_claims_it(demo):
    """The shared beat scan leases any due event; the lab's seal event must not be reachable until claimed."""
    from django.db.models.signals import post_save

    from apps.ct import tasks
    from apps.ct.models import CTOutboxEvent
    from apps.production.models import PredictionRecord

    scanned = []

    def scan(sender, instance, created, **kw):
        if created and not scanned:
            event = CTOutboxEvent.objects.get(project=instance.project, kind="seal-window")
            scanned.append(tasks.claim(event.pk))

    post_save.connect(scan, sender=PredictionRecord)
    try:
        run = attempt(demo)
        env = resilience_lab.Env(run)
        run._cleanup()
    finally:
        post_save.disconnect(scan, sender=PredictionRecord)
    assert scanned == [None]
    assert env.window.status == "sealed"


def test_lost_seal_claim_is_a_harness_error(demo, monkeypatch):
    monkeypatch.setattr("apps.ct.tasks.claim", lambda _pk: None)
    run = attempt(demo)
    setup, scenario, _ = resilience_lab.drive("quota-burst")
    document = run.run(scenario, setup)
    assert document["outcome"] == "failed" and "seal-window" in document["reason"]
    assert run.stop_reason().startswith("harness error")
    assert document["invariants"]["cleanup"]


def case(demo, scenario, **kw):
    run = attempt(demo, **kw)
    run.run(scenario)
    return run


def test_stop_reason_separates_samples_from_harness_errors(demo):
    def observed(a):
        passing(a)
        a.check("event_completed", False, "event not re-delivered once")

    def violating(a):
        passing(a)
        a.check("champion", False, "Champion switched unexpectedly")

    def crashing(a):
        raise KeyError("bug in the scenario")

    def timing_out(a):
        a.wait_until(lambda: False, 0)

    assert case(demo, observed).stop_reason() is None
    assert case(demo, timing_out).stop_reason() is None
    assert "champion" in case(demo, violating).stop_reason()
    assert case(demo, crashing).stop_reason().startswith("harness error")
    assert case(demo, lambda a: None).stop_reason().startswith("harness error")  # never verified anything


@pytest.fixture
def batch(demo, monkeypatch, tmp_path):
    owner, project = demo
    monkeypatch.setenv("RQ2_LAB", "1")
    monkeypatch.setitem(rq2.PROTOCOL, "probe_seconds", .05)
    calls = []

    def run(scenario, repeats=3):
        def counted(a, env):
            calls.append(a.seed)
            scenario(a, env)

        monkeypatch.setitem(resilience_lab.SCENARIOS, "missing-callback", counted)
        call_command("run_resilience", "--variant", "missing-callback", "--owner", str(owner.public_id),
                     "--project", str(project.public_id), "--revision", "t", "--repeats", str(repeats), "--seed", "7",
                     "--out", str(tmp_path))
    return run, calls


def test_command_records_observed_failures_and_keeps_going(batch):
    def observed(a, env):
        passing(a)
        a.check("event_completed", False, "event not re-delivered once")

    run, calls = batch
    run(observed)
    assert calls == [7, 8, 9]
    assert list(ResilienceRun.objects.order_by("seed").values_list("outcome", flat=True)) == ["failed"] * 3


def test_command_stops_on_a_harness_error(batch):
    def crashing(a, env):
        raise KeyError("bug in the scenario")

    run, calls = batch
    with pytest.raises(CommandError, match="harness error"):
        run(crashing)
    assert calls == [7]
    assert ResilienceRun.objects.count() == 1  # the failed case is still recorded

"""Fault drivers against an isolated scratch Project, driving the real CT code paths.

Each driver follows the catalog in rq2-v1.json: mark injected, detected, restored and recovered
where the catalog defines them, then check the invariants. The scratch Project is removed by the
Runner's undo stack. Training and build timeouts need the executor and are not driven here.
"""

import hashlib
import json
import threading
import time
import uuid
from datetime import timedelta
from unittest.mock import patch

from django.db import close_old_connections, connections, transaction
from django.test import Client
from django.utils import timezone

from apps.catalog.models import ModelProject
from apps.ct import argo_gate, pipeline, policy, publication, tasks
from apps.ct.evidence import create_window, seal_window
from apps.ct.labeling import enqueue, release, reserve, submit_feedback
from apps.ct.models import (
    CTOutboxEvent, DatasetSnapshot, EvaluationGate, LabelBudget, LabelLedgerEntry, LabelRequest,
    MaintenancePolicy, MaintenanceRun,
)
from apps.deployment.models import Build, Deployment, Endpoint
from apps.deployment.execution.argo_recovery import apply_argo_observation
from apps.observability.execution.observations import apply_observation
from apps.training.jobs.models import TrainingJob
from apps.deployment.serving.rollout_tasks import _mark_deployment_succeeded
from apps.production.models import PredictionRecord
from apps.experiments.resilience_k8s import QUEUE
from apps.experiments.resilience_runner import HarnessError
from common.api.exceptions import Conflict


class NotDriven(Exception):
    pass


class Store:
    """In-memory object store with an outage switch."""

    def __init__(self):
        self.objects, self.down, self.bucket = {}, False, "rq2-lab"

    def put(self, key, value, _type):
        self.objects[key] = value
        return type("Put", (), {"uri": key})

    def compute_sha256(self, key):
        return hashlib.sha256(self.objects[key]).hexdigest()

    def read(self, uri, max_bytes=None):
        if self.down:
            raise TimeoutError("object store unavailable")
        return self.objects[uri]


class Null:
    def __getattr__(self, name):
        return lambda *args, **kwargs: None


class Env:
    def __init__(self, attempt, cluster_for=None):
        self.attempt, self.store = attempt, Store()
        tag = attempt.id.hex[:10]
        self.project = ModelProject.objects.create(owner=attempt.owner, name=f"rq2-lab-{tag}")
        attempt.undo(self.remove)
        self.cluster = cluster_for(self.project) if cluster_for else None  # refuses a Project outside the lab
        self.champion = self.project.versions.create(version="1")
        self.old = self.deployment(self.champion, succeeded=True)
        self.project.active_deployment = self.old
        self.project.save(update_fields=["active_deployment"])
        ref = DatasetSnapshot.objects.create(
            project=self.project, role="reference", manifest_uri="s3://lab/ref.csv",
            manifest_checksum="a" * 64, schema_checksum="b" * 64,
        )
        now = timezone.now()
        self.policy = MaintenancePolicy.objects.create(
            project=self.project, version=1, policy_kind="b4", checksum="lab", is_active=True,
            config={
                "threshold": .8, "atc_threshold": .7, "calibration_id": "lab", "reference_pk": ref.pk,
                "features": ["x"], "model": "lab", "calibration_version": "calibration-A",
                "class_mapping": {"0": "negative", "1": "positive"},
                "pool_percent": {"verify": 60, "train": 20, "gate": 20}, "grace_seconds": 20,
                "drift_min_samples": 1, "champion_pk": self.champion.pk,
                "operations": {"previous_deployment_retention_seconds": 600, "recovery_timeout_seconds": 3},
            },
        )
        self.budget = LabelBudget.objects.create(
            project=self.project, episode_key=f"rq2-{tag}", seed=attempt.seed, deadline_at=now + timedelta(hours=1),
            total_quota=5, verify_quota=5, train_quota=2, gate_quota=2,
        )
        end = now - timedelta(minutes=2)
        with transaction.atomic():  # the shared beat scan leases any due event, so hide the seal event until we claim it
            self.window = create_window(self.policy, self.budget, self.champion.pk, end - timedelta(minutes=10), end)
            self.seal_event = self.project.ct_outbox_events.get(kind="seal-window")
            CTOutboxEvent.objects.filter(pk=self.seal_event.pk).update(available_at=now + timedelta(hours=1))
        for _ in range(40):
            row = PredictionRecord.objects.create(
                project=self.project, model_version=self.champion, observed_at=self.window.starts_at,
                features={"x": 8}, prediction="negative", positive_class_probability=.72,
                class_mapping={"0": "negative", "1": "positive"}, calibration_version="calibration-A",
                decision_threshold=.8,
            )
            PredictionRecord.objects.filter(pk=row.pk).update(created_at=self.window.freeze_at)
        with transaction.atomic():  # the update locks the row, so a scan that sees it due skips it
            CTOutboxEvent.objects.filter(pk=self.seal_event.pk).update(available_at=timezone.now())
            sealing = tasks.claim(self.seal_event.pk)
        if sealing is None:
            raise HarnessError("The seal-window event was leased by another worker before the Runner claimed it.")
        seal_window(sealing, self.window, self.store, now)
        self.window.refresh_from_db()
        attempt.business_ids.update(window_id=self.window.public_id)
        self.before = self.state()

    def deployment(self, version, succeeded=False, **fields):
        build = Build.objects.create(project=self.project, version=version, status="ready")
        return Deployment.objects.create(
            version=version, build=build, status="succeeded" if succeeded else "deploying", **fields,
        )

    def probe(self):
        return ModelProject.objects.values_list("active_deployment__version__version", flat=True).get(pk=self.project.pk)

    def state(self):
        self.project.refresh_from_db()
        return {
            "active": self.project.active_deployment_id,
            "deployments": Deployment.objects.filter(version__project=self.project).count(),
            "runs": MaintenanceRun.objects.filter(project=self.project).count(),
        }

    def remove(self):
        from apps.catalog.projects.deletion import finalize_project_deletion

        # Cleanup may run inside a caller's transaction. Django would close
        # that connection because its autocommit state differs from the default.
        if not connections[self.project._state.db].in_atomic_block:
            close_old_connections()
        project = ModelProject.objects.filter(pk=self.project.pk).first()
        if project:
            project.deletion_state = "deleting"
            project.save(update_fields=["deletion_state"])
            CTOutboxEvent.objects.filter(project=project).update(lease_until=None, lease_token=None)  # lab workers are gone
            with patch("apps.catalog.projects.deletion.invalidate_model_server_cache", lambda _v: None), \
                    patch("infrastructure.redis.redis_client", lambda: Null()):
                finalize_project_deletion(project, storage=Null())

    def budget_ok(self):
        b = LabelBudget.objects.get(pk=self.budget.pk)
        pools = ("verify", "train", "gate")
        return (all(getattr(b, f"{p}_held") + getattr(b, f"{p}_used") <= getattr(b, f"{p}_quota") for p in pools)
                and sum(getattr(b, f"{p}_{s}") for p in pools for s in ("held", "used")) <= b.total_quota)

    def verify(self, *, active=None, extra_deployments=0):
        """Invariants shared by all cases. `active` is the Deployment the Champion may legally end on."""
        after, a = self.state(), self.attempt
        a.logical_jobs = after["runs"] - self.before["runs"]
        decisions = list(MaintenanceRun.objects.filter(project=self.project).values_list("decision_id", flat=True))
        a.check("budget", self.budget_ok(), "held + used exceeds a quota")
        a.check("unique_job", len(decisions) == len(set(decisions)) and a.logical_jobs <= 1, "duplicate logical job")
        a.check("unique_deployment", after["deployments"] - self.before["deployments"] <= 1 + extra_deployments,
                "extra Deployment")
        a.check("champion", after["active"] == (active or self.old).pk, "Champion switched unexpectedly")

    def candidate(self, state, gate_status="pass"):
        version = self.project.versions.create(version="2")
        staging = self.deployment(version, is_staging=True)
        Endpoint.objects.create(deployment=staging, public_url="", internal_url="http://lab:5001")
        _mark_deployment_succeeded(staging)
        decision = policy.record(self.window, "retrain", "lab")
        run = MaintenanceRun.objects.create(
            project=self.project, decision=decision, expected_champion=self.champion, expected_deployment=self.old,
            build=staging.build, candidate=version, deployment=staging, state=state,
            candidate_baseline={
                "threshold": .7, "calibration_version": "new", "atc_threshold": .68,
                "reference_errors": {"rows": 2, "errors": 0},
                "reference": {"uri": "s3://lab/ref", "sha256": "ref", "rows": 2},
                "calibration": {"uri": "s3://lab/cal", "sha256": "cal", "rows": 2},
            },
        )
        EvaluationGate.objects.create(run=run, candidate=version, champion=self.champion,
                                      gate_snapshot=self.window.reference_snapshot, status=gate_status)
        self.attempt.business_ids.update(
            maintenance_run_id=run.public_id, version_id=version.public_id, deployment_id=staging.public_id,
            previous_deployment_id=self.old.public_id,
        )
        return run

    def training_run(self):
        """A running CT run whose training job (Argo backend) has been submitted and is executing."""
        decision = policy.record(self.window, "retrain", "lab")
        run = MaintenanceRun.objects.create(
            project=self.project, decision=decision, expected_champion=self.champion,
            expected_deployment=self.old, state="running",
        )
        pipeline.setup_training(run)
        TrainingJob.objects.filter(pk=run.training_job_id).update(
            backend="argo", status="running", submitted_at=timezone.now(), started_at=timezone.now(),
        )
        run.refresh_from_db()
        self.attempt.business_ids.update(maintenance_run_id=run.public_id, training_job_id=run.training_job.public_id)
        return run

    def event(self, kind, aggregate):
        return tasks.claim(enqueue(self.project.pk, kind, aggregate).pk)

    def gate_attempt(self):
        run = self.candidate("awaiting_gate", gate_status="running")
        attempt = run.step_attempts.create(
            step="gate", attempt_number=1, backend="argo", idempotency_key=f"{run.public_id}/gate/1",
            status="running", started_at=timezone.now(),
        )
        self.attempt.business_ids["step_attempt_id"] = attempt.public_id
        return run, attempt

    def gate_result(self, run, attempt):
        body = json.dumps({"attempt": str(attempt.public_id), "candidate": str(run.candidate.public_id),
                           "status": "scored"}).encode()
        self.store.objects[pipeline.gate.result_uri(run, attempt, self.store)] = body
        return pipeline.gate.checksum(body)

    def reserved(self, count=1, seconds=3600):
        values = {"purpose": "verify", "count": count, "round": 1,
                  "expires_at": timezone.now() + timedelta(seconds=seconds)}
        result = reserve(self.window, values, "r")
        self.attempt.business_ids["label_request_id"] = result["id"]
        return LabelRequest.objects.get(public_id=result["id"])


def ledger_count(env, kind):
    return LabelLedgerEntry.objects.filter(budget=env.budget, entry_type=kind).count()


def quota_burst(a, env):
    outcomes = []

    def one(round_number):
        close_old_connections()
        try:
            values = {"purpose": "verify", "count": 1, "round": round_number, "expires_at": env.budget.deadline_at}
            outcomes.append(("ok", reserve(env.window, values, f"b{round_number}")))
        except Conflict as exc:
            outcomes.append(("rejected", str(exc)))
        finally:
            close_old_connections()

    a.mark("injected")
    threads = [threading.Thread(target=one, args=(i,)) for i in range(1, 9)]
    for thread in threads:
        thread.start()
    a.wait_until(lambda: any(kind == "rejected" for kind, _ in outcomes), 30, .05)
    a.mark("detected")
    for thread in threads:
        thread.join()
    a.mark("restored")
    accepted = [row for kind, row in outcomes if kind == "ok"]
    a.check("quota_rejects", len(accepted) == 5 and len(outcomes) == 8, f"accepted {len(accepted)} of {len(outcomes)}")
    release(LabelRequest.objects.get(public_id=accepted[0]["id"]), key="burst-end")
    values = {"purpose": "verify", "count": 1, "round": 20, "expires_at": env.budget.deadline_at}
    a.business_ids["label_request_id"] = reserve(env.window, values, "after")["id"]
    a.mark("recovered")
    env.verify()


def duplicate_reserve(a, env):
    values = {"purpose": "verify", "count": 2, "round": 1, "expires_at": env.budget.deadline_at}
    a.mark("injected")
    first = reserve(env.window, values, "same")
    again = reserve(env.window, values, "same")
    a.mark("detected")
    a.check("replay_identical", first == again, "replayed reserve returned a different result")
    a.check("single_ledger", ledger_count(env, "reserve") == 1, "more than one reserve ledger entry")
    a.business_ids["label_request_id"] = first["id"]
    env.verify()


def duplicate_feedback(a, env):
    request = env.reserved()
    item = request.items.first()
    a.mark("injected")
    first = submit_feedback(request, item.public_id, "1", "fb")
    again = submit_feedback(request, item.public_id, "1", "fb")
    a.mark("detected")
    a.check("replay_identical", first == again, "replayed feedback differs")
    a.check("single_ledger", ledger_count(env, "commit") == 1, "feedback charged more than once")
    env.verify()


def payload_conflict(a, env):
    values = {"purpose": "verify", "count": 1, "round": 1, "expires_at": env.budget.deadline_at}
    a.business_ids["label_request_id"] = reserve(env.window, values, "k")["id"]
    a.mark("injected")
    try:
        reserve(env.window, {**values, "count": 2}, "k")
        a.check("conflict_code", False, "changed payload was accepted")
    except Conflict:
        a.check("conflict_code", True)
    a.mark("detected")
    env.verify()


def expired(a, env):
    request = env.reserved(seconds=2)
    item = request.items.first()
    a.wait_until(lambda: timezone.now() >= request.expires_at, 10, .2)
    a.mark("injected")
    try:
        submit_feedback(request, item.public_id, "1", "late")
        a.check("expired_rejected", False, "late feedback was accepted")
    except Conflict:
        a.check("expired_rejected", True)
    a.mark("detected")
    release(request)
    a.check("budget_released", LabelBudget.objects.get(pk=env.budget.pk).verify_held == 0, "expired hold not returned")
    env.verify()


def worker_death(a, env, *, after_effect):
    cluster = env.cluster
    if cluster:
        original = cluster.replicas()
        a.undo(lambda: cluster.scale(original))
        cluster.scale(1)  # the real test worker, which will be killed mid-task
        a.wait_until(lambda: cluster.ready() >= 1, 180, 2)
    request = env.reserved(count=2, seconds=1)
    a.wait_until(lambda: timezone.now() >= request.expires_at, 10, .1)
    pending = CTOutboxEvent.objects.get(project=env.project, kind="expire-labels", aggregate_id=request.public_id)
    CTOutboxEvent.objects.filter(pk=pending.pk).update(available_at=timezone.now())
    event = tasks.claim(pending.pk)
    if after_effect:
        tasks.handle_event(event)  # the side effect landed, the completion write did not
    if cluster:
        cluster.scale(0)
        a.wait_until(lambda: cluster.ready() == 0, 120, 1)
    a.mark("injected")
    a.wait_until(lambda: tasks.due_events(timezone.now()).filter(pk=event.pk).exists(), 240, .2)
    a.mark("detected")
    if cluster:
        # Keep the shared workers' periodic scan from taking the event before the replacement is up.
        CTOutboxEvent.objects.filter(pk=event.pk).update(available_at=timezone.now() + timedelta(hours=1))
        cluster.scale(1)
        a.wait_until(lambda: cluster.ready() >= 1, 180, 2)
    a.mark("restored")  # replacement worker is ready
    if cluster:
        CTOutboxEvent.objects.filter(pk=event.pk).update(available_at=timezone.now())
        tasks.process_ct_event.apply_async(args=[event.pk], queue=QUEUE)  # only the rq2-test worker listens
        a.wait_until(lambda: CTOutboxEvent.objects.get(pk=event.pk).completed_at is not None, 120, 1)
    else:
        tasks.process_ct_event.run(event.pk)
    event = CTOutboxEvent.objects.get(pk=event.pk)
    a.check("event_completed", event.completed_at is not None and event.attempts == 2, "event not re-delivered once")
    a.mark("recovered")
    a.check("single_ledger", ledger_count(env, "release") == 1, "hold released twice")
    env.verify()


def worker_after_outbox(a, env):
    worker_death(a, env, after_effect=False)


def worker_before_callback(a, env):
    worker_death(a, env, after_effect=True)


def deliver(attempt, status, uid, digest="a" * 64):
    response = Client(HTTP_HOST="localhost").post(
        f"/internal/executions/ct-gate/{attempt.public_id}/observations/",
        {"status": status, "workflow_uid": uid, "sha256": digest}, content_type="application/json",
        HTTP_AUTHORIZATION=f"Bearer {argo_gate._token(attempt, 'observe')}",
    )
    return response.json()["status"]


def callback_case(a, env, *, late):
    run, attempt = env.gate_attempt()
    digest, uid = env.gate_result(run, attempt), str(a.id)
    a.mark("injected")  # the workflow finished and its callback was dropped
    polls = []
    with patch("apps.ct.argo_gate.ArgoWebhookClient") as client:
        client.return_value.trigger.side_effect = lambda url, payload: polls.append(payload)
        argo_gate.inspect_or_dispatch(run, attempt, env.store)
    a.wait_until(lambda: bool(polls), 5, .05)
    a.mark("detected")  # the reconciler asked Argo about the workflow
    if late:
        time.sleep(2)
    a.check("callback_accepted", deliver(attempt, "completed", uid, digest) == "accepted", "callback refused")
    a.mark("restored")
    attempt.refresh_from_db()
    result = argo_gate.inspect_or_dispatch(run, attempt, env.store)[1]
    a.check("verified_result", bool(result) and result["status"] == "scored", "Gate result not verified")
    a.mark("recovered")
    env.verify()


def missing_callback(a, env):
    callback_case(a, env, late=False)


def late_callback(a, env):
    callback_case(a, env, late=True)


def duplicate_callback(a, env):
    _, attempt = env.gate_attempt()
    a.mark("injected")
    first = deliver(attempt, "completed", str(a.id))
    second = deliver(attempt, "completed", str(a.id))
    a.mark("detected")
    a.check("single_final_state", (first, second) == ("accepted", "ignored"), f"{first}/{second}")
    env.verify()


def reordered_callback(a, env):
    _, attempt = env.gate_attempt()
    a.mark("injected")
    first = deliver(attempt, "completed", str(a.id))
    second = deliver(attempt, "running", str(a.id))
    a.mark("detected")
    attempt.refresh_from_db()
    a.check("no_regression", (first, second) == ("accepted", "ignored")
            and attempt.workflow_observation["status"] == "completed", "stale callback moved the state back")
    env.verify()


def gate_timeout(a, env):
    run, attempt = env.gate_attempt()
    type(attempt).objects.filter(pk=attempt.pk).update(started_at=timezone.now() - pipeline.GATE_TIMEOUT)
    event = env.event("maintenance", run.public_id)
    a.mark("injected")
    pipeline.observe_gate(event, pipeline.run_query().get(pk=run.pk), env.store)
    run.refresh_from_db()
    a.check("deadline_reason", run.state == "failed" and run.error_message == "gate_deadline_exceeded", run.error_message)
    a.mark("detected")
    a.mark("restored")  # the Gate is finalised and the Champion keeps serving
    cleanup = tasks.claim(CTOutboxEvent.objects.filter(project=env.project, kind="cleanup-maintenance").first().pk)
    with patch.object(argo_gate, "stop", lambda r, t: True):
        a.check("cleanup_event", pipeline.cleanup(cleanup) is True, "cleanup did not finish")
    active = MaintenanceRun.objects.filter(project=env.project, state__in=MaintenanceRun.ACTIVE_STATES)
    a.check("slot_free", not active.exists(), "an active run still blocks the next cycle")
    a.mark("recovered")
    env.verify()


def executor_deadline(a, env, *, kind, reason):
    """The executor row is past its deadline: the real observation path fails it, then the CT run fails."""
    run = env.training_run()
    row = run.training_job
    if kind == "build":
        row = run.build = Build.objects.create(
            project=env.project, backend="argo", status="building", package_uri="s3://lab/pkg", error_message="",
            execution_deadline_at=timezone.now() - timedelta(seconds=1),
        )
        run.save(update_fields=["build", "updated_at"])
        TrainingJob.objects.filter(pk=run.training_job_id).update(status="completed")
    token = uuid.uuid4()
    type(row).objects.filter(pk=row.pk).update(
        execution_deadline_at=timezone.now() - timedelta(seconds=1), execution_check_token=token,
        execution_check_lease_until=timezone.now() + timedelta(minutes=5),
    )
    row.refresh_from_db()
    event = env.event("maintenance", run.public_id)
    a.mark("injected")
    with patch("apps.deployment.execution.argo_recovery._verified_build_result", lambda _b: None),             patch("apps.deployment.builds.cleanup.cleanup_failed_build_artifacts", Null()):
        if kind == "build":
            apply_argo_observation(row, kind, token, {"status": "running"}, deadline_check=True)
        else:
            apply_observation(kind, row.public_id, token, {"status": "running"})
    row.refresh_from_db()
    a.check("executor_failed", row.status == "failed", f"{kind} stayed {row.status}")
    a.mark("detected")
    a.mark("restored")  # the executor slot is released
    pipeline.advance(event)
    run.refresh_from_db()
    a.check("deadline_reason", run.state == "failed" and run.error_message == reason, run.error_message)
    active = MaintenanceRun.objects.filter(project=env.project, state__in=MaintenanceRun.ACTIVE_STATES)
    a.check("slot_free", not active.exists(), "an active run still blocks the next cycle")
    a.mark("recovered")
    env.verify()


def training_timeout(a, env):
    executor_deadline(a, env, kind="training", reason="training_failed_or_cancelled")


def build_timeout(a, env):
    executor_deadline(a, env, kind="build", reason="build_or_registration_failed")


def object_unavailable(a, env):
    run, attempt = env.gate_attempt()
    digest = env.gate_result(run, attempt)
    a.mark("injected")
    env.store.down = True
    a.undo(lambda: setattr(env.store, "down", False))
    try:
        pipeline.gate.read_result(run, attempt, env.store, digest)
        a.check("outage_seen", False, "read succeeded during outage")
    except TimeoutError:
        a.check("outage_seen", True)
    a.mark("detected")
    env.store.down = False
    a.mark("restored")
    a.check("verified_result", pipeline.gate.read_result(run, attempt, env.store, digest)["status"] == "scored",
            "retry failed")
    a.mark("recovered")
    env.verify()


def checksum_mismatch(a, env):
    run, attempt = env.gate_attempt()
    env.gate_result(run, attempt)
    original = env.window.reference_snapshot.manifest_checksum
    a.mark("injected")
    try:
        pipeline.gate.read_result(run, attempt, env.store, "f" * 64)
        a.check("mismatch_rejected", False, "bad checksum was accepted")
    except ValueError:
        a.check("mismatch_rejected", True)
    a.mark("detected")
    snapshot = DatasetSnapshot.objects.get(pk=env.window.reference_snapshot_id)
    a.check("snapshot_intact", snapshot.manifest_checksum == original, "snapshot changed")
    env.verify()


def cutover_unhealthy(a, env):
    run = env.candidate("awaiting_update")
    event = env.event("maintenance", run.public_id)
    publication.cutover(event, run)
    a.check("candidate_serving", env.probe() == "2", "cutover did not switch")
    a.mark("injected")  # the candidate is unhealthy while serving
    publication.apply_observation(event, run, False, True)
    a.mark("detected")

    def rolled_back():
        publication.apply_observation(event, run, False, True)
        return MaintenanceRun.objects.get(pk=run.pk).state == "rolled_back"

    a.wait_until(rolled_back, 60, .5)
    a.mark("restored")  # the previous Deployment serves again
    a.wait_until(lambda: env.probe() == "1", 10, .2)
    a.mark("recovered")
    env.verify()


def gate_rejected(a, env):
    run = env.candidate("awaiting_update")
    EvaluationGate.objects.filter(run=run).update(status="fail")
    event = env.event("maintenance", run.public_id)
    a.mark("injected")
    finished = publication.cutover(event, run)
    run.refresh_from_db()
    a.mark("detected")
    a.check("rejected", finished and run.state == "failed", run.state)
    env.verify()


def champion_superseded(a, env):
    run = env.candidate("awaiting_update")
    event = env.event("maintenance", run.public_id)
    publication.cutover(event, run)
    manual = env.deployment(env.champion, succeeded=True)
    ModelProject.objects.filter(pk=env.project.pk).update(active_deployment=manual)
    a.mark("injected")  # an operator changes the Champion mid-run
    publication.apply_observation(event, run, False, True)
    run.refresh_from_db()
    a.mark("detected")
    a.check("superseded", run.state == "superseded", run.state)
    env.verify(active=manual, extra_deployments=1)


SCENARIOS = {fn.__name__.replace("_", "-"): fn for fn in (
    quota_burst, duplicate_reserve, duplicate_feedback, payload_conflict, expired,
    worker_after_outbox, worker_before_callback,
    missing_callback, late_callback, duplicate_callback, reordered_callback,
    gate_timeout, training_timeout, build_timeout, object_unavailable, checksum_mismatch,
    cutover_unhealthy, gate_rejected, champion_superseded,
)}


CLUSTER_VARIANTS = {"worker-after-outbox", "worker-before-callback"}


def drive(variant, cluster_for=None):
    """Return (setup, scenario, probe) for a variant. Setup builds the scratch Project before the baseline.

    `cluster_for(project)` supplies the K3s handle for CLUSTER_VARIANTS; without it they run in-process.
    """
    if variant not in SCENARIOS:
        raise NotDriven(variant)
    holder = {}

    def setup(attempt):
        holder["env"] = Env(attempt, cluster_for if variant in CLUSTER_VARIANTS else None)

    return setup, lambda attempt: SCENARIOS[variant](attempt, holder["env"]), lambda: holder["env"].probe()

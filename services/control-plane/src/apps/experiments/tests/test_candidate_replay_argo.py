"""Self-service Candidate on the Argo (K3s) execution backend, with mocked Argo clients."""

from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import Mock, patch
from uuid import uuid4

import pytest
from django.utils import timezone

from apps.ct.tests.test_core import ObjectStore  # noqa: F401
from apps.experiments.tests.test_candidate_replay import REPLAYS, candidate_world, stage  # noqa: F401
from apps.experiments.tests.test_dataset_replay import action, setup_owner, world  # noqa: F401

pytestmark = pytest.mark.django_db

BACKENDS = ("TRAINING_BACKEND", "BUILD_BACKEND", "DEPLOYMENT_BACKEND", "CT_GATE_BACKEND")


def use_argo(settings):
    for name in BACKENDS:
        setattr(settings, name, "argo")
    settings.ARGO_CT_GATE_WEBHOOK_URL = "http://argo.test/ct-gate"
    settings.ARGO_RECONCILE_WEBHOOK_URL = "http://argo.test/reconcile"


@pytest.fixture
def argo(candidate_world, settings):  # noqa: F811
    use_argo(settings)
    return candidate_world


def claimed(case, run, kind="maintenance"):
    from apps.ct.labeling import enqueue
    from apps.ct.tasks import claim

    return claim(enqueue(case.project.pk, kind, run.public_id).pk)


def retrain(case, monkeypatch):
    """Create a real self-service run through the policy, as the Replay reconciler does."""
    from apps.ct import policy
    from apps.ct.evidence import create_window

    session = case.session
    config = session.policy.config
    for name in ("retrain", "gate"):
        config["pilot_model"][name].update(rows=2, positives=1)
    session.policy.save(update_fields=["config"])
    window = create_window(session.policy, session.budget, case.version.pk, session.checked_at,
                           session.checked_at + timedelta(seconds=30))
    session.windows.add(window)
    rows = {
        "train": [SimpleNamespace(public_id=uuid4(), true_label=label, prediction=SimpleNamespace(features={"x": 1}))
                  for label in ("0", "1")],
        "gate": [SimpleNamespace(public_id=uuid4(), true_label=label) for label in ("0", "1")],
        "verify": Mock(**{"count.return_value": 0}),
    }
    monkeypatch.setattr(policy, "label_rows", lambda _, pool: rows[pool])
    assert policy.collect(case.project, window, timezone.now())
    return case.project.maintenance_runs.get()


def start_training(case, monkeypatch):
    from apps.ct import datasets, pipeline
    from apps.training.jobs.storage_scope import expected_training_uris

    run = retrain(case, monkeypatch)
    event = claimed(case, run)

    def prepare(_, job, __):
        uris = expected_training_uris(job, "bucket")
        return {"code": {"uri": uris["code"], "sha256": "1" * 64}, "output_uri": uris["output"],
                "requirements": "scikit-learn", "retrain_rows": 2, "new_labels": 2}

    monkeypatch.setattr(datasets, "prepare_run", prepare)
    monkeypatch.setattr("apps.training.jobs.lifecycle._enqueue", Mock())
    assert pipeline.advance(event) is False  # frozen run becomes a pending Training Job
    assert pipeline.advance(event) is False  # the Job is prepared and submitted
    run.refresh_from_db()
    return run, event


def other_tenant(django_user_model, case):
    from apps.ct.models import MaintenancePolicy

    project = type(case.project).objects.create(name="Other", owner=setup_owner(django_user_model, "other-argo@example.com"))
    config = case.session.policy.config
    return project, MaintenancePolicy.objects.create(project=project, version=1, config=config)


def test_candidate_needs_one_execution_backend(candidate_world, settings):  # noqa: F811
    from apps.ct import recipes

    project = candidate_world.project
    assert recipes.enabled(project)
    use_argo(settings)
    assert recipes.enabled(project)
    settings.ARGO_CT_GATE_WEBHOOK_URL = ""
    assert not recipes.enabled(project)
    settings.ARGO_CT_GATE_WEBHOOK_URL = "http://argo.test/ct-gate"
    settings.BUILD_BACKEND = "docker"
    assert not recipes.enabled(project)


def test_submit_reserves_quota_and_blocks_other_work(argo, monkeypatch, django_user_model):
    from apps.ct import candidate
    from apps.training.jobs.lifecycle import _submit_job_atomic
    from apps.training.resources.models import TrainingQuotaReservation
    from apps.training.resources.quota import TrainingConcurrencyExceeded
    from apps.training.tests.factories import training_job
    from infrastructure.execution.training import ArgoTrainingBackend

    run, _ = start_training(argo, monkeypatch)
    job = run.training_job
    assert (job.backend, job.status, job.vcpu, job.memory_mb) == ("argo", "queued", 2, 4096)
    assert TrainingQuotaReservation.objects.get(job_id=job.public_id, active=True).resource == "cpu_medium"
    assert run.step_attempts.get(step="training").backend == "argo"

    client = Mock()
    storage = Mock(bucket="bucket", presigned_get=lambda uri, expires_in: f"https://storage.test/{uri}")
    ArgoTrainingBackend(client=client, storage=storage).run(job)
    payload = client.trigger.call_args.args[1]
    assert (payload["vcpu"], payload["memory"], payload["tenant_id"]) == (2, 4096, argo.project.owner.tenant_id)

    project, policy = other_tenant(django_user_model, argo)
    assert candidate.admission_reason(project, policy) == "heavy_job_quota_exceeded"
    rival = training_job(project=project, backend="argo", vcpu=2, memory_mb=4096, max_runtime_seconds=900)
    with pytest.raises(TrainingConcurrencyExceeded):
        _submit_job_atomic(rival, verified_gpu_id="")


def test_training_success_builds_and_failure_releases_the_slot(argo, monkeypatch, django_user_model):
    from apps.ct import candidate, pipeline
    from apps.training.resources.quota import lock_owner, update_observation

    run, event = start_training(argo, monkeypatch)
    job = run.training_job
    job.status = "completed"
    job.save(update_fields=["status"])
    build = Mock(return_value=False)
    monkeypatch.setattr(pipeline, "build_candidate", build)
    assert pipeline.advance_run(event, run) is False
    build.assert_called_once()

    job.status = "failed"
    job.save(update_fields=["status"])
    assert pipeline.advance_run(event, run)
    run.refresh_from_db()
    assert (run.state, run.error_message) == ("failed", "training_failed_or_cancelled")
    project, policy = other_tenant(django_user_model, argo)
    assert candidate.admission_reason(project, policy) == "heavy_job_quota_exceeded"  # reservation and cleanup pending
    lock_owner(job.owner_id)
    assert update_observation(job, stopped=True, never_started=True)
    argo.project.ct_outbox_events.filter(kind="cleanup-maintenance").update(completed_at=timezone.now())
    assert not candidate.admission_reason(project, policy)


def test_build_uses_the_argo_backend(argo, monkeypatch):
    from apps.ct import pipeline

    run, event = start_training(argo, monkeypatch)
    from apps.deployment.models import Build

    request = Mock(return_value=(Build.objects.create(project=argo.project, status="queued", backend="argo"), True))
    monkeypatch.setattr(pipeline, "select_training_outputs", lambda run: run.training_job)
    monkeypatch.setattr(pipeline, "request_training_build", request)
    pipeline.build_candidate(event, run, Mock())
    assert request.call_args.kwargs["backend"] == "argo"
    assert request.call_args.kwargs["maintenance_run_id"] == run.pk


def test_stop_cancels_job_and_keeps_slot_until_argo_confirms(argo, monkeypatch, django_user_model):
    from apps.ct import candidate, pipeline
    from apps.training.resources.quota import lock_owner, update_observation

    run, _ = start_training(argo, monkeypatch)
    job = run.training_job
    action(argo, argo.session, "stop")
    run.refresh_from_db()
    assert (run.state, run.error_message) == ("held", "replay_cancelled")
    argo.project.ct_outbox_events.filter(kind="maintenance").update(lease_until=None)
    cleanup = claimed(argo, run, "cleanup-maintenance")
    monkeypatch.setattr(pipeline.gate, "remove", lambda *_: True)
    monkeypatch.setattr("apps.observability.execution.leases.enqueue_safely", Mock())
    assert pipeline.cleanup(cleanup) is False
    job.refresh_from_db()
    assert job.status == "cancelling" and job.execution_stop_requested
    assert pipeline.cleanup(cleanup) is False  # reservation is held until the runtime is confirmed stopped
    lock_owner(job.owner_id)
    assert update_observation(job, stopped=True, never_started=True)
    job.status = "cancelled"
    job.save(update_fields=["status"])
    assert pipeline.cleanup(cleanup) is True
    project, policy = other_tenant(django_user_model, argo)
    cleanup.completed_at = timezone.now()
    cleanup.save(update_fields=["completed_at"])
    assert not candidate.admission_reason(project, policy)


@pytest.mark.parametrize(("score", "decision", "end_state"), [
    (0.4, None, "failed"),
    (0.7, "reject", "held"),
    (0.7, "approve", "applied"),
    (0.7, "approve", "rolled_back"),
])
def test_argo_gate_then_approve_and_deploy(argo, monkeypatch, score, decision, end_state):
    from apps.ct import argo_gate, pipeline, publication

    case = argo
    case.storage.bucket = "bucket"
    run = stage(case)
    run.build.__class__.objects.filter(pk=run.build_id).update(backend="argo")
    run.deployment.__class__.objects.filter(pk=run.deployment_id).update(backend="argo")
    event = claimed(case, run)
    attempt = run.step_attempts.get(step="gate")
    assert attempt.backend == "argo"
    card = {"primary": .5, "recall": .5, "fnr": .5, "brier": .2}
    result = {"status": "scored", "gate": {"candidate": {**card, "primary": score}, "champion": card},
              "historical_holdout": {"candidate": card, "champion": card}}
    webhook = Mock()
    monkeypatch.setattr(argo_gate, "ArgoWebhookClient", lambda: webhook)

    pipeline.observe_gate(event, run, case.storage)  # submits the Workflow and asks for observations
    urls = [call.args[0] for call in webhook.trigger.call_args_list]
    assert urls[0] == "http://argo.test/ct-gate" and "http://argo.test/reconcile" in urls
    assert webhook.trigger.call_args_list[0].args[1]["spec_url"].endswith(f"/gate-attempts/{attempt.public_id}/spec/")
    run.refresh_from_db()
    assert run.state == "awaiting_gate"

    attempt.workflow_uid, attempt.workflow_observation = str(uuid4()), {"status": "completed", "sha256": "a" * 64}
    attempt.save(update_fields=["workflow_uid", "workflow_observation"])
    monkeypatch.setattr("apps.ct.gate.read_result", lambda *_: result)
    monkeypatch.setattr(publication, "runtime_healthy", lambda _: True)
    pipeline.observe_gate(event, run, case.storage)
    run.refresh_from_db()
    case.project.refresh_from_db()
    assert case.project.active_deployment_id == run.expected_deployment_id
    url = f"{REPLAYS}{case.session.public_id}/"
    assert case.client.get(url + "candidate/").json()["gate"]["status"] == ("pass" if decision else "fail")
    if not decision:
        assert run.state == end_state
        return
    assert run.state == "awaiting_update" and run.deployment.is_staging
    response = case.client.post(url + decision + "/", {"run_id": str(run.public_id)}, format="json")
    assert response.status_code == 200, response.json()
    if decision == "reject":
        run.refresh_from_db()
        assert (run.state, run.error_message) == (end_state, "candidate_rejected")
        return
    run.refresh_from_db()
    assert pipeline.advance_run(event, run) is False
    run.refresh_from_db()
    case.project.refresh_from_db()
    assert run.state == "verifying_cutover" and case.project.active_deployment_id == run.deployment_id
    if end_state == "rolled_back":
        run.unhealthy_since = timezone.now() - timedelta(minutes=3)
        run.save(update_fields=["unhealthy_since"])
        assert publication.apply_observation(event, run, False, True)
    else:
        assert not publication.apply_observation(event, run, True, False)
        run.step_attempts.filter(step="verify_runtime").update(started_at=timezone.now() - timedelta(minutes=3))
        assert publication.apply_observation(event, run, True, False)
    run.refresh_from_db()
    case.project.refresh_from_db()
    assert run.state == end_state
    assert case.project.active_deployment_id == (run.deployment_id if end_state == "applied" else run.expected_deployment_id)


def test_gate_cleanup_stops_the_argo_workflow(argo, monkeypatch):
    from apps.ct import argo_gate, gate

    run = stage(argo)
    attempt = run.step_attempts.get(step="gate")
    webhook = Mock()
    monkeypatch.setattr(argo_gate, "ArgoWebhookClient", lambda: webhook)
    assert gate.remove(run, attempt) is False
    assert webhook.trigger.call_args.args[1]["stop"] is True
    attempt.workflow_observation = {"status": "stopped", "sha256": ""}
    assert gate.remove(run, attempt) is True


def test_research_argo_training_is_not_blocked_without_a_candidate(argo, django_user_model):
    from apps.training.jobs.lifecycle import _submit_job_atomic
    from apps.training.resources.models import TrainingQuotaReservation
    from apps.training.tests.factories import training_job

    job = training_job(project=argo.project, backend="argo", vcpu=2, memory_mb=4096, max_runtime_seconds=900)
    with patch("apps.training.jobs.lifecycle._enqueue"):
        _submit_job_atomic(job, verified_gpu_id="")
    assert TrainingQuotaReservation.objects.filter(job_id=job.public_id, active=True).exists()

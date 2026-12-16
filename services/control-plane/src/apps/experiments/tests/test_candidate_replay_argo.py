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
    settings.ARGO_DEPLOY_WEBHOOK_URL = "http://argo.test/deploy"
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


def stage_argo(argo, monkeypatch, client):
    from apps.ct import pipeline, publication
    from apps.deployment.models import Build
    from apps.deployment.serving import rollout_tasks
    from apps.training.resources.quota import update_observation
    from infrastructure.execution.serving import ArgoDeploymentBackend

    run, event = start_training(argo, monkeypatch)
    run.training_job.status = "completed"
    run.training_job.save(update_fields=["status"])
    assert update_observation(run.training_job, stopped=True, started_at=run.training_job.submitted_at)
    run.build = Build.objects.create(
        project=argo.project, version=argo.project.versions.create(version="candidate"), backend="argo",
        status="ready", image_uri="registry.test/model:build", image_digest="sha256:" + "a" * 64,
    )
    run.save(update_fields=["build"])
    pipeline.advance(event)
    run.refresh_from_db()
    assert run.state == "awaiting_gate", run.error_message
    assert run.deployment.is_staging
    assert run.deployment.backend == "argo" and run.deployment.status == "pending"
    webhook = Mock()
    backend = ArgoDeploymentBackend(client=webhook, storage=argo.storage, http=Mock())
    champion = run.expected_deployment
    champion.backend = "argo"
    champion.save(update_fields=["backend"])
    backend.deploy(champion)
    monkeypatch.setattr(rollout_tasks, "deployment_backend", lambda name: backend)
    monkeypatch.setattr(publication, "deployment_backend", lambda name: backend)
    monkeypatch.setattr(rollout_tasks.mark_deployment_unconfirmed, "apply_async", Mock())
    monkeypatch.setattr("apps.deployment.execution.logs.redis_client", Mock())
    deployment_id = str(run.deployment.public_id)
    assert rollout_tasks.execute_deployment(deployment_id) == "deploying"
    url, payload = webhook.trigger.call_args.args
    assert url == "http://argo.test/deploy"
    assert payload["model_version_id"] == str(run.candidate.public_id)
    assert payload["image_name"] == "registry.test/model@" + run.build.image_digest
    assert payload["container_name"] == f"deploy-{deployment_id}"
    assert not pipeline.advance(event)
    assert not run.step_attempts.filter(step="gate").exists()
    response = client.post(
        f"/internal/webhooks/deployments/{deployment_id}/",
        {"status": "succeeded", "workflow_name": payload["container_name"]},
        content_type="application/json", HTTP_X_DEPLOYMENT_CALLBACK_TOKEN=payload["callback_token"],
    )
    assert response.json()["status"] == "succeeded"
    run.refresh_from_db()
    argo.project.refresh_from_db()
    assert argo.project.active_deployment_id == run.expected_deployment_id
    assert not run.deployment.endpoint.public_url
    return run, event, backend


def test_delete_waits_for_staging_and_champion(argo, client, monkeypatch):
    from apps.catalog.projects import deletion
    from apps.deployment.models import Deployment
    from apps.observability.execution.argo_stops import confirm_stop

    run, event, backend = stage_argo(argo, monkeypatch, client)
    event.lease_until = None
    event.save(update_fields=["lease_until"])
    monkeypatch.setattr("infrastructure.execution.deployment_backend", lambda _: backend)
    monkeypatch.setattr("infrastructure.redis.redis_client", Mock())
    monkeypatch.setattr("apps.training.jobs.logs.delete_training_logs", Mock())
    monkeypatch.setattr(deletion, "invalidate_model_server_cache", Mock())
    monkeypatch.setattr(deletion, "project_cleanup_backend", Mock())
    project = deletion.request_project_deletion(argo.project)
    backend.client.reset_mock()
    assert deletion.run_project_cleanup(project)["waiting_for_stop"]
    requests = [call.args[1] for call in backend.client.trigger.call_args_list]
    assert {item["resource_id"] for item in requests if item["stop"]} == {
        str(run.deployment.public_id), str(run.expected_deployment.public_id),
    }
    confirm_stop(run.expected_deployment, "deployment")
    assert deletion.run_project_cleanup(project)["waiting_for_stop"]
    confirm_stop(run.deployment, "deployment")
    deletion.run_project_cleanup(project)
    deletion.project_cleanup_backend.return_value.run.assert_called_once()
    deletion.finalize_project_deletion(project, storage=Mock())
    assert not Deployment.objects.filter(pk__in=[run.deployment_id, run.expected_deployment_id]).exists()


@pytest.mark.parametrize(("score", "decision", "end_state"), [
    (0.4, None, "failed"),
    (0.7, "reject", "held"),
    (0.7, "approve", "applied"),
    (0.7, "approve", "rolled_back"),
    (0.7, "approve", "failed"),
])
def test_argo_gate_then_approve_and_deploy(argo, client, monkeypatch, score, decision, end_state):
    from apps.ct import argo_gate, pipeline, publication
    from apps.deployment.serving.rollout_tasks import stop_deployment

    case = argo
    case.storage.bucket = "bucket"
    run, event, backend = stage_argo(case, monkeypatch, client)
    ref = {"uri": "s3://bucket/gate", "sha256": "abc", "rows": 2}
    monkeypatch.setattr(pipeline.datasets, "prepare_candidate_gate", lambda *_: (ref, ref))
    monkeypatch.setattr(pipeline, "S3Storage", lambda: case.storage)
    assert not pipeline.advance(event)
    run.refresh_from_db()
    attempt = run.step_attempts.get(step="gate")
    assert attempt.backend == "argo"
    calibration = run.expected_champion.artifacts.get(kind="calibration")
    case.storage.objects[calibration.uri] = b'{"calibration_version": "v1-example", "decision_threshold": 0.5}'
    run.candidate.artifacts.create(kind="calibration", uri=calibration.uri, checksum=calibration.checksum)
    storage = Mock(bucket="bucket", read=lambda uri, **_: case.storage.objects[uri])
    spec = pipeline.gate.specification(run, attempt, storage)
    assert spec["candidate"]["version"] == str(run.candidate.public_id)
    assert spec["candidate"]["url"] == f"http://deploy-{run.deployment.public_id}-svc.mlops-paas-serving.svc.cluster.local:5001"
    assert spec["champion"]["url"] == run.expected_deployment.endpoint.internal_url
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
    pipeline.observe_gate(event, run, case.storage)
    run.refresh_from_db()
    case.project.refresh_from_db()
    assert case.project.active_deployment_id == run.expected_deployment_id
    url = f"{REPLAYS}{case.session.public_id}/"
    assert case.client.get(url + "candidate/").json()["gate"]["status"] == ("pass" if decision else "fail")
    if decision:
        assert run.state == "awaiting_update" and run.deployment.is_staging
        response = case.client.post(url + decision + "/", {"run_id": str(run.public_id)}, format="json")
        assert response.status_code == 200, response.json()
        run.refresh_from_db()
    if decision == "reject":
        assert run.error_message == "candidate_rejected"
    if decision == "approve":
        backend.http.request.return_value.json.side_effect = [
            {"model_loaded": True, "status": "healthy", "project_id": str(case.project.public_id),
             "model_version_id": str(version.public_id)}
            for version in (run.candidate, run.candidate if end_state == "failed" else run.expected_champion)
        ]
        pipeline.advance_run(event, run)
        run.refresh_from_db()
        case.project.refresh_from_db()
        if end_state == "failed":
            assert run.error_message == "rollback_target_unavailable_before_cutover"
    if end_state in {"applied", "rolled_back"}:
        assert run.state == "verifying_cutover" and case.project.active_deployment_id == run.deployment_id
        assert not run.deployment.is_staging and run.deployment.endpoint.public_url
        assert run.previous_deployment.status == "succeeded"
        if end_state == "rolled_back":
            run.unhealthy_since = timezone.now() - timedelta(minutes=3)
            run.save(update_fields=["unhealthy_since"])
            assert publication.apply_observation(event, run, False, True)
        else:
            assert not publication.apply_observation(event, run, True, False)
            run.step_attempts.filter(step="verify_runtime").update(started_at=timezone.now() - timedelta(minutes=3))
            assert publication.apply_observation(event, run, True, False)

    event.lease_until = None
    event.save(update_fields=["lease_until"])
    attempt.workflow_observation = {"status": "stopped"}
    attempt.save(update_fields=["workflow_observation"])
    assert pipeline.cleanup(claimed(case, run, "cleanup-maintenance"))
    run.refresh_from_db()
    case.project.refresh_from_db()
    assert run.state == end_state
    assert case.project.active_deployment_id == (run.deployment_id if end_state == "applied" else run.expected_deployment_id)
    assert case.project.active_deployment.status == "succeeded"
    retired = run.expected_deployment if end_state == "applied" else run.deployment
    assert retired.status == "stopped"
    assert stop_deployment(str(retired.public_id)) == "stopping"
    stop = backend.client.trigger.call_args.args[1]
    assert stop["stop"] and stop["resource_id"] == str(retired.public_id)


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

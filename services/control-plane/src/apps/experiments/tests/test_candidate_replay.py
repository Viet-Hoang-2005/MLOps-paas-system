from datetime import timedelta
from uuid import uuid4

import pytest
from django.utils import timezone

from common.contracts import validator

from apps.experiments.models import ReplaySession
from apps.experiments.tests.test_dataset_replay import REPLAYS, create, scenario_id, setup_owner, world  # noqa: F401
from apps.ctconfig.tests.test_api import client_for

pytestmark = pytest.mark.django_db


def test_report_is_owned_and_exports_v1(world, django_user_model):  # noqa: F811
    session_id = create(world, scenario_id(world)).json()["id"]
    session = ReplaySession.objects.get(public_id=session_id)
    session.state = "stopped"
    session.save(update_fields=["state"])
    url = f"{REPLAYS}{session_id}/report/"
    other = setup_owner(django_user_model, "someone-else@example.com")
    assert client_for(other).get(url).status_code == 404
    response = world.client.get(url)
    assert response.status_code == 200
    report = response.json()["report"]
    assert report["session_id"] == session_id
    assert validator.validate(report).valid, validator.validate(report).errors
    assert world.client.get(url + "?download=csv")["Content-Type"].startswith("text/csv")


def test_only_owner_can_approve_a_session_run(world, django_user_model, settings):  # noqa: F811
    settings.CT_CANDIDATE_ENABLED = True
    session_id = create(world, scenario_id(world)).json()["id"]
    url = f"{REPLAYS}{session_id}/approve/"
    other = setup_owner(django_user_model, "someone-else@example.com")
    assert client_for(other).post(url, {"run_id": str(uuid4())}, format="json").status_code == 404
    assert world.client.post(url, {"run_id": str(uuid4())}, format="json").status_code == 409

@pytest.fixture
def candidate_world(world, settings, monkeypatch):  # noqa: F811
    import hashlib
    import io
    import json
    from zipfile import ZipFile

    from apps.ct import recipes
    from apps.ct.tests.test_core import ObjectStore
    from apps.training.jobs.models import TrainingJob
    from apps.training.jobs.storage_scope import expected_training_uris
    from apps.training.outputs.models import TrainingOutput
    from apps.training.workspace.models import TrainingWorkspace
    from common.contracts import validator
    from common.contracts.validator import checksum

    class _RecipeStore(ObjectStore):
        bucket = "artifacts"

        def read(self, uri, max_bytes=None):
            return self.objects[uri]

    settings.CT_CANDIDATE_ENABLED = True
    storage = _RecipeStore()
    monkeypatch.setattr(recipes, "S3Storage", lambda: storage)
    world.storage = storage
    url = f"/api/projects/{world.project.public_id}/ct/configurations/recipes/"
    listing = world.client.get(url).json()
    assert listing["candidate_enabled"] is True and listing["recipes"] == []
    assert set(listing["capabilities"]["supported_flavors"]) == {"sklearn", "pytorch"}
    assert listing["capabilities"]["cpu_profiles"] == ["small", "medium", "large"]

    recipe_doc = json.loads((validator.SCHEMA_DIR.parents[1] / "examples/v1/valid/recipe.bank-marketing-hgb.json").read_bytes())
    requirements_text = "scikit-learn==1.6.1\n"
    workspace = TrainingWorkspace.objects.create(
        owner=world.project.owner,
        entry_point="train.py",
        model_flavor="sklearn",
    )
    job = TrainingJob.objects.create(
        workspace=workspace,
        owner=world.project.owner,
        project=None,
        backend="docker",
        storage_layout="tenant",
        status="completed",
        model_flavor="sklearn",
        entry_point="train.py",
        input_revision=workspace.revision,
        vcpu=2,
        memory_mb=4096,
        max_runtime_seconds=900,
        requirements_text=requirements_text,
    )
    uris = expected_training_uris(job, storage.bucket)
    buf = io.BytesIO()
    with ZipFile(buf, "w") as archive:
        archive.writestr("train.py", "print('train')\n")
        archive.writestr("config.json", json.dumps({"max_iter": 10}))
        archive.writestr("requirements.txt", requirements_text)
        archive.writestr("feature_schema.json", json.dumps({"feature_order": ["x"]}))
    storage.objects[uris["code"]] = buf.getvalue()
    job.code_snapshot_uri = uris["code"]
    job.output_uri = uris["output"]
    job.save(update_fields=["code_snapshot_uri", "output_uri"])
    for role, filename in recipe_doc["outputs"].items():
        group = "model" if role == "model" else "metadata"
        rel = f"Model/{filename}" if group == "model" else f"Metadata/{filename}"
        uri = f"{uris['output'].rstrip('/')}/{rel}"
        raw = b"{}" if filename.endswith(".json") else b"binary-model"
        storage.objects[uri] = raw
        TrainingOutput.objects.create(
            job=job,
            relative_path=rel,
            s3_uri=uri,
            checksum=hashlib.sha256(raw).hexdigest(),
            size_bytes=len(raw),
            metadata={"contract": 2, "group": group},
        )
    recipe_doc["workspace"]["snapshot_id"] = str(job.public_id)

    result = world.client.post(url, recipe_doc, format="json")
    assert result.status_code == 201, result.json()
    world.recipe = result.json()
    assert world.client.post(url, recipe_doc, format="json").json() == world.recipe
    for purpose in ("initial_train", "validation", "calibration", "reference", "historical_holdout"):
        world.dataset.sets[purpose] = {"rows": 6, "sha256": "2" * 64}
    world.dataset.save(update_fields=["sets"])
    revision = world.project.config_revisions.get()
    revision.document["bindings"]["recipe_id"] = world.recipe["id"]
    revision.document["cutover"]["mode"] = "manual_approval"
    revision.checksum = checksum(revision.document)
    revision.save(update_fields=["document", "checksum"])
    job = revision.baselines.get()
    job.inputs["revision_sha256"] = revision.checksum
    job.save(update_fields=["inputs"])
    world.scenario["execution_mode"] = "candidate_only"
    world.session = ReplaySession.objects.get(public_id=create(world, scenario_id(world)).json()["id"])
    return world


def stage(case):
    from apps.ct import pipeline, policy
    from apps.ct.evidence import create_window
    from apps.deployment.models import Build, Deployment, Endpoint

    session = case.session
    start = session.checked_at
    end = start + timedelta(seconds=30)
    window = create_window(session.policy, session.budget, case.version.pk, start, end)
    window.verification = {"terminal": True}
    window.save(update_fields=["verification"])
    session.windows.add(window)
    session.current_window = window
    session.state = "running"
    session.save()
    decision = policy.record(window, "retrain", "label_requirements_met")
    champion = case.project.active_deployment
    version = case.project.versions.create(version="candidate")
    build = Build.objects.create(project=case.project, version=version, status="ready", backend="docker")
    deployed = Deployment.objects.create(version=version, build=build, status="succeeded", backend="docker", is_staging=True)
    Endpoint.objects.create(deployment=deployed, internal_url="http://candidate:5001")
    run = case.project.maintenance_runs.create(
        decision=decision, expected_champion=case.version, expected_deployment=champion, build=build,
        candidate=version, deployment=deployed, state="awaiting_gate", deadline_at=session.budget.deadline_at,
        recipe={"session_id": str(session.public_id), "prepared": {"gate": {"uri": "s3://test/gate", "sha256": "abc", "rows": 2}}},
        dataset_snapshot=case.project.dataset_snapshots.first(),
    )
    pipeline.setup_training(run)
    run.training_job.status = "completed"
    run.training_job.submitted_at = timezone.now()
    run.training_job.save(update_fields=["status", "submitted_at"])
    run.state = "awaiting_gate"
    run.save(update_fields=["state"])
    pipeline.start_gate(run)
    return run


@pytest.mark.parametrize(("score", "decision", "end_state"), [
    (0.4, None, "failed"),
    (0.7, "reject", "held"),
    (0.7, "approve", "applied"),
    (0.7, "approve", "rolled_back"),
])
def test_gate_and_manual_decision(candidate_world, monkeypatch, score, decision, end_state):
    from apps.ct import pipeline, publication
    from apps.ct.labeling import enqueue
    from apps.ct.tasks import claim

    case = candidate_world
    run = stage(case)
    event = claim(enqueue(case.project.pk, "maintenance", run.public_id).pk)
    score_card = {"primary": .5, "recall": .5, "fnr": .5, "brier": .2}
    result = {
        "status": "scored",
        "gate": {"candidate": {**score_card, "primary": score}, "champion": score_card},
        "historical_holdout": {"candidate": score_card, "champion": score_card},
    }
    monkeypatch.setattr(pipeline.gate, "inspect_or_dispatch", lambda *_: ("container", result, ""))
    monkeypatch.setattr(publication, "runtime_healthy", lambda _: True)
    pipeline.observe_gate(event, run, case.storage)
    run.refresh_from_db()
    case.project.refresh_from_db()
    assert case.project.active_deployment_id == run.expected_deployment_id
    url = f"{REPLAYS}{case.session.public_id}/"
    status = case.client.get(url + "candidate/").json()
    assert status["gate"]["status"] == ("pass" if decision else "fail")
    if decision:
        assert pipeline.advance_run(event, run) is False
        case.project.refresh_from_db()
        assert case.project.active_deployment_id == run.expected_deployment_id
        run.refresh_from_db()
        assert run.state == "awaiting_update", run.error_message
        assert publication.expected(case.project, run)
        assert publication.revision_current(case.project, run), run.decision.policy.config["pilot_lock_sha256"]
        assert run.deadline_at > timezone.now()
        response = case.client.post(url + decision + "/", {"run_id": str(run.public_id)}, format="json")
        assert response.status_code == 200, response.json()
    if decision == "approve":
        run.refresh_from_db()
        assert pipeline.advance_run(event, run) is False
        run.refresh_from_db()
        case.project.refresh_from_db()
        assert run.state == "verifying_cutover"
        assert case.project.active_deployment_id == run.deployment_id
        assert case.project.baseline_runs.get().invalidated_at is None
        if end_state == "rolled_back":
            run.unhealthy_since = timezone.now() - timedelta(minutes=3)
            run.save(update_fields=["unhealthy_since"])
            assert publication.apply_observation(event, run, False, True)
        else:
            assert not publication.apply_observation(event, run, True, False)
            run.step_attempts.filter(step="verify_runtime").update(started_at=timezone.now() - timedelta(minutes=3))
            assert publication.apply_observation(event, run, True, False)
            assert case.project.config_revisions.get().state == "published"
            assert case.project.maintenance_policies.count() == 1
    run.refresh_from_db()
    case.project.refresh_from_db()
    assert run.state == end_state
    expected_deployment = run.deployment_id if end_state == "applied" else run.expected_deployment_id
    assert case.project.active_deployment_id == expected_deployment
    if decision == "approve":
        assert (case.project.baseline_runs.get().invalidated_at is not None) == (end_state == "applied")


def test_candidate_exclusion_and_stop(candidate_world, django_user_model):
    from apps.ct import candidate
    from apps.ct.models import MaintenancePolicy
    from apps.experiments.tests.test_dataset_replay import action

    case = candidate_world
    run = stage(case)
    run.decision.policy.config["compute_budget"]["max_vcpu_seconds"] = 1
    assert candidate.admission_reason(case.project, run.decision.policy) == "compute_quota_exceeded"
    run.decision.policy.config["compute_budget"]["max_vcpu_seconds"] = 7200
    assert candidate.admission_reason(case.project, run.decision.policy) == "compute_quota_exceeded"
    owner = setup_owner(django_user_model, "other-candidate@example.com")
    project = type(case.project).objects.create(name="Other Candidate", owner=owner)
    other = MaintenancePolicy.objects.create(project=project, version=1, config=run.decision.policy.config)
    assert candidate.admission_reason(project, other) == "heavy_job_quota_exceeded"
    action(case, case.session, "stop")
    run.refresh_from_db()
    assert run.state == "held" and run.error_message == "replay_cancelled"
    cleanup = case.project.ct_outbox_events.get(kind="cleanup-maintenance", aggregate_id=run.public_id)
    assert candidate.admission_reason(project, other) == "heavy_job_quota_exceeded"
    cleanup.completed_at = timezone.now()
    cleanup.save(update_fields=["completed_at"])
    assert not candidate.admission_reason(project, other)


def test_project_deletes_generated_training(candidate_world, monkeypatch):
    from unittest.mock import Mock

    from apps.catalog.projects.deletion import finalize_project_deletion, project_cleanup_manifest
    from apps.training.jobs.storage_scope import training_prefix_for

    case = candidate_world
    run = stage(case)
    job = run.training_job
    run.build.image_uri = f"local/project-{case.project.public_id}:candidate"
    run.build.save(update_fields=["image_uri"])
    assert run.build.image_uri in project_cleanup_manifest(case.project)["image_uris"]
    storage = Mock()
    monkeypatch.setattr("infrastructure.redis.redis_client", lambda: Mock())
    monkeypatch.setattr("apps.catalog.projects.deletion.invalidate_model_server_cache", Mock())
    monkeypatch.setattr("apps.training.jobs.logs.delete_training_logs", Mock())
    case.project.deletion_state = "deleting"
    case.project.save(update_fields=["deletion_state"])
    finalize_project_deletion(case.project, storage=storage)
    storage.delete_prefix.assert_any_call(f"{training_prefix_for(job)}/")
    assert not type(job).objects.filter(pk=job.pk).exists()
    assert not ReplaySession.objects.filter(pk=case.session.pk).exists()

@pytest.mark.parametrize("access_mode", ["private", "public"])
def test_retrain_queues_one_job_and_hides_gate_rows(candidate_world, monkeypatch, access_mode):
    candidate_world.project.access_mode = access_mode
    candidate_world.project.save(update_fields=["access_mode"])
    from types import SimpleNamespace
    from unittest.mock import Mock

    from apps.ct import datasets, pipeline, policy, recipes
    from apps.ct.evidence import create_window
    from apps.ct.tasks import claim
    from apps.ctconfig import snapshots
    from apps.training.jobs.models import TrainingJob

    case = candidate_world
    session = case.session
    config = session.policy.config
    for name in ("retrain", "gate"):
        config["pilot_model"][name].update(rows=2, positives=1)
    session.policy.save(update_fields=["config"])
    window = create_window(session.policy, session.budget, case.version.pk, session.checked_at,
                           session.checked_at + timedelta(seconds=30))
    session.windows.add(window)
    features = ["x"]
    training = [SimpleNamespace(public_id=uuid4(), true_label=label, prediction=SimpleNamespace(features={"x": 23}))
                for label in ("0", "1")]
    gate_feedback = [SimpleNamespace(public_id=uuid4(), true_label=label) for label in ("0", "1")]
    by_pool = {"train": training, "gate": gate_feedback, "verify": Mock(**{"count.return_value": 0})}
    monkeypatch.setattr(policy, "label_rows", lambda _, pool: by_pool[pool])
    assert policy.collect(case.project, window, timezone.now())
    run = case.project.maintenance_runs.get()
    assert run.decision.action == "retrain"
    assert run.recipe["session_id"] == str(session.public_id)
    assert run.recipe["id"] == case.recipe["id"]
    assert run.recipe["feedback"]["gate"] == [str(row.public_id) for row in gate_feedback]
    event = claim(case.project.ct_outbox_events.get(kind="maintenance", aggregate_id=run.public_id).pk)
    assert pipeline.advance(event) is False
    run.refresh_from_db()
    assert TrainingJob.objects.filter(project=case.project).count() == 1
    assert run.training_job.entry_point == "train.py" and run.training_job.model_flavor == "sklearn"

    schema_ref = run.recipe["files"]["feature_schema.json"]
    candidate_files = {
        ref["uri"]: case.storage.objects[ref["uri"]] for ref in run.recipe["files"].values()
    }
    candidate_files[schema_ref["uri"]] = b'{"feature_order":["x"],"numeric_features":["x"],"categorical_features":[]}'
    monkeypatch.setattr(datasets, "read", lambda _, ref, *args: candidate_files[ref["uri"]])
    source = SimpleNamespace(features=features, label_classes=["neg", "pos"], split_counts={"initial_train": 2})
    monkeypatch.setattr(datasets, "candidate_snapshot", lambda _: source)

    def partitions(snapshot, purposes):
        assert snapshot is source and purposes == set(recipes.PURPOSES.values())
        for purpose in purposes:
            yield {"purpose": purpose, "features": {"x": 1}}, 0
            yield {"purpose": purpose, "features": {"x": 2}}, 1

    monkeypatch.setattr(snapshots, "iter_purposes", partitions)
    files, requirements, rows = datasets.candidate_inputs(run, case.storage, training)
    assert rows == 2
    assert files["retrain.csv"] == b"x,y\n1,0\n2,1\n23,0\n23,1\n"
    assert "gate.csv" not in files and "historical_holdout.csv" not in files
    assert "scikit-learn==" in requirements


def test_empty_recipe_payload_is_rejected(candidate_world):
    url = f"/api/projects/{candidate_world.project.public_id}/ct/configurations/recipes/"
    assert candidate_world.client.post(url, {}, format="json").status_code == 400
    val = candidate_world.client.post(f"{url}validate/", {"document": {}}, format="json")
    assert val.status_code == 200 and val.json()["valid"] is False
    dry = candidate_world.client.post(
        f"{url}dry-run/",
        {"dataset_id": str(candidate_world.dataset.public_id), "document": {}},
        format="json",
    )
    assert dry.status_code == 400


def test_candidate_without_a_run_returns_json_null(candidate_world):
    response = candidate_world.client.get(f"{REPLAYS}{candidate_world.session.public_id}/candidate/")
    assert response.status_code == 200
    assert response.json() is None


def test_cancelled_candidate_keeps_slot_until_build_stops(candidate_world, monkeypatch):
    from apps.ct import pipeline
    from apps.ct.tasks import claim
    from apps.experiments.tests.test_dataset_replay import action

    case = candidate_world
    run = stage(case)
    run.build.source_job = run.training_job
    run.build.status = "building"
    run.build.save(update_fields=["source_job", "status"])
    action(case, case.session, "stop")
    event = claim(case.project.ct_outbox_events.get(kind="cleanup-maintenance", aggregate_id=run.public_id).pk)
    monkeypatch.setattr(pipeline.gate, "remove", lambda *_: True)
    assert pipeline.cleanup(event) is False
    run.build.refresh_from_db()
    assert run.build.status == "cancelled"
    assert run.build.completed_at is None
    assert pipeline.cleanup(event) is False
    run.build.completed_at = timezone.now()
    run.build.save(update_fields=["completed_at"])
    assert pipeline.cleanup(event) is True

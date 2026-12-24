import json
from copy import deepcopy
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import Mock
from uuid import uuid4, uuid5

import pytest
from django.contrib.auth.models import Group, Permission
from django.utils import timezone

from apps.catalog.models import ModelProject
from apps.ct import policy
from apps.ct import tasks as ct_tasks
from apps.ct.evidence import freeze_membership
from apps.ct.labeling import enqueue, issue_evaluator_token, reserve, submit_feedback
from apps.ctconfig import snapshots
from apps.ctconfig.template import B4
from apps.ctconfig.tests.test_api import Storage, champion, client_for
from apps.experiments import dataset_replay, session_feedback, tasks
from apps.experiments.models import ReplaySession
from apps.production.models import PredictionRecord
from apps.scoring import service
from apps.scoring.tasks import score_session
from common.contracts.validator import SCHEMA_DIR, checksum, validate_dto
from infrastructure.storage.paths import dataset_prefix

pytestmark = pytest.mark.django_db
REPLAYS = "/api/experiments/replays/"


def setup_owner(django_user_model, email):
    owner = django_user_model.objects.create_user(email, "password")
    owner.user_permissions.add(*Permission.objects.filter(
        codename__in=("use_self_service", "run_scoring", "add_dataset"),
    ))
    return owner


@pytest.fixture
def world(settings, django_user_model, monkeypatch):
    settings.CT_ENABLED = settings.CT_SELF_SERVICE_ENABLED = settings.SCORING_ENABLED = True
    owner = setup_owner(django_user_model, "replay@example.com")
    project = ModelProject.objects.create(name="Replay", owner=owner)
    version = champion(project, "v1", Storage())
    build = project.active_deployment.build
    build.image_digest = "sha256:" + "f" * 64
    build.save(update_fields=["image_digest"])
    dataset = project.datasets.create(
        version_id=version.public_id, file_name="data.csv", size_bytes=10, state="ready", verified=True,
        snapshot_digest="a" * 64, labels_sha256="b" * 64,
        document={"columns": {"features": {"order": ["x"]}, "label": {"positive": "pos", "negative": "neg"},
                              "label_time": {"mode": "ordinal_column"}}},
        sets={"replay": {"rows": 11, "sha256": "c" * 64}},
    )
    dataset.labels_key = dataset_prefix(owner.tenant_id, project.public_id, dataset.public_id) + (
        f"private/labels-{dataset.labels_sha256}.csv"
    )
    dataset.save(update_fields=["labels_key"])
    document = deepcopy(B4["document"])
    document["window"]["size_rows"] = 4
    document["bindings"].update(dataset_id=str(dataset.public_id), champion_version_id=str(version.public_id))
    revision = project.config_revisions.create(document=document, checksum=checksum(document),
                                               state="published", revision=1)
    reference = project.dataset_snapshots.create(role="reference", manifest_uri="s3://test/ref.csv")
    calibration = project.dataset_snapshots.create(role="calibration", manifest_uri="s3://test/cal.csv")
    project.baseline_runs.create(
        revision=revision, version=version, dataset_id=dataset.public_id, state="ready",
        inputs={"deployment_pk": project.active_deployment_id, "revision_sha256": revision.checksum,
                "dataset_sha256": dataset.snapshot_digest,
                "artifact_checksums": dict(version.artifacts.values_list("kind", "checksum"))},
        result={
            "artifact_checksums": dict(version.artifacts.values_list("kind", "checksum")),
            "dataset_sha256": dataset.snapshot_digest, "sha256": "d" * 64,
            "threshold": 0.5, "atc_threshold": 0.45, "calibration_version": "v1-example",
            "class_mapping": {"0": "neg", "1": "pos"}, "features": ["x"],
            "reference_errors": {"errors": 0, "rows": 5},
            "reference": {"pk": reference.pk, "id": str(reference.public_id)},
            "calibration": {"pk": calibration.pk, "id": str(calibration.public_id)},
        },
    )
    fixture = SCHEMA_DIR.parents[1] / "examples/v1/valid/scenario.bank-marketing-hgb.json"
    scenario = json.loads(fixture.read_text(encoding="utf-8"))
    scenario["bindings"].update(policy_revision_id=str(revision.public_id), dataset_id=str(dataset.public_id),
                                champion_version_id=str(version.public_id))
    scenario["limits"].update(max_rows=10, max_predictions=9)
    scenario["scoring"]["batch_size"] = 3
    scenario["label_clock"].update(delay_windows_min=0, delay_windows_max=0)

    def rows(snapshot, role, *, with_clock):
        assert with_clock and role == "replay" and snapshot.snapshot_id == str(dataset.public_id)
        for index in range(11):
            yield {"sample_id": f"row-{index}", "features": {"x": index}, "event_time": str(index)}

    def score(scoring, items):
        assert scoring.version_id == version.pk and scoring.scope == "replay"
        return {key: {"ok": True, "prediction": "pos", "positive_class_probability": 0.8, "confidence": 80,
                      "decision_threshold": 0.5, "calibration_version": "v1-example",
                      "class_mapping": {"0": "neg", "1": "pos"}} for key, _ in items}

    monkeypatch.setattr(snapshots, "iter_rows", rows)
    scorer = Mock(side_effect=score)
    monkeypatch.setattr(service, "score_batch", scorer)
    monkeypatch.setattr(tasks.reconcile_replay, "delay", Mock())
    monkeypatch.setattr(tasks.score_session, "delay", Mock(side_effect=service.run))
    return SimpleNamespace(project=project, version=version, dataset=dataset, client=client_for(owner),
                           scenario=scenario, scorer=scorer,
                           url=f"/api/projects/{project.public_id}/replay/scenarios/")


def scenario_post(world, suffix="", *, client=None):
    return (client or world.client).post(world.url + suffix, {"document": world.scenario}, format="json")


def scenario_id(world):
    result = scenario_post(world)
    assert result.status_code == 201, result.json()
    return result.json()["id"]


def create(world, scenario, key=None, *, prior=None, mode="step", client=None):
    return (client or world.client).post(
        REPLAYS, {"scenario_id": scenario, "mode": mode, "rerun_of_session_id": prior}, format="json",
        HTTP_IDEMPOTENCY_KEY=key or str(uuid4()),
    )


def action(world, session, action_name):
    session.refresh_from_db()
    result = world.client.post(f"{REPLAYS}{session.public_id}/{action_name}/",
                               {"expected_version": session.version}, format="json", HTTP_IDEMPOTENCY_KEY=str(uuid4()))
    assert result.status_code == 200, result.json()
    session.refresh_from_db()


def step(world, session):
    action(world, session, "advance")
    tasks.reconcile_replay(session.public_id)
    tasks.reconcile_replay(session.public_id)
    session.refresh_from_db()
    assert session.current_window_id is not None


def test_existing_self_service_group_keeps_replay_access(world):
    owner = world.project.owner
    owner.user_permissions.clear()
    owner.groups.add(Group.objects.get(name="self-service"))
    world.client = client_for(type(owner).objects.get(pk=owner.pk))
    assert create(world, scenario_id(world)).status_code == 201


def test_plan_override_can_deny_replay_with_existing_permissions(world):
    from apps.experiments.models import ReplayPlan, ReplayPlanAssignment

    scenario = scenario_id(world)
    plan = ReplayPlan.objects.create(name="disabled", replay_enabled=False)
    ReplayPlanAssignment.objects.create(account=world.project.owner, plan=plan)
    assert scenario_post(world).status_code == 404
    assert create(world, scenario).status_code == 404
    assert world.client.get(REPLAYS).json()["sessions"] == []


@pytest.mark.parametrize(("field", "at_limit"), [("max_windows", 3), ("max_predictions", 9)])
def test_plan_limits_recheck_existing_scenarios_in_api_and_worker(world, field, at_limit):
    from apps.experiments.models import ReplayPlan, ReplayPlanAssignment

    scenario = scenario_id(world)
    plan = ReplayPlan.objects.create(name="limited", **{field: at_limit})
    ReplayPlanAssignment.objects.create(account=world.project.owner, plan=plan)
    created = create(world, scenario)
    assert created.status_code == 201
    session = ReplaySession.objects.get(public_id=created.json()["id"])
    action(world, session, "advance")
    setattr(plan, field, at_limit - 1)
    plan.save(update_fields=[field])
    assert create(world, scenario).status_code == 409
    scoring = dataset_replay.scoring_for(session)
    score_session(str(scoring.public_id))
    scoring.refresh_from_db()
    assert scoring.state == "failed" and scoring.stop_reason == "replay_input_unavailable"
    tasks.reconcile_replay(session.public_id)
    session.refresh_from_db()
    assert session.error and "plan" in session.error
    world.scorer.assert_not_called()


def test_plan_candidate_cap_checks_vcpu_seconds_at_admission(world, monkeypatch):
    from apps.ct import candidate
    from apps.experiments.models import ReplayPlan, ReplayPlanAssignment

    monkeypatch.setattr(candidate.recipes, "enabled", lambda project: True)
    plan = ReplayPlan.objects.create(name="limited", max_candidate_vcpu_seconds=0)
    ReplayPlanAssignment.objects.create(account=world.project.owner, plan=plan)
    config = {"compute_budget": {"max_training_jobs": 1, "max_vcpu_seconds": 3600},
              "automation_recipe": {"document": {"resources": {"max_runtime_seconds": 1}}}}
    reason = candidate.admission_reason(world.project, SimpleNamespace(config=config))
    assert reason == "candidate_plan_limit_exceeded"


def test_preview_pins_caps_quota_and_isolates_reruns(world):
    preview = scenario_post(world, "preview/").json()
    dto = validate_dto("ReplayScenarioPreviewResponse", preview)
    assert dto.valid, dto.errors
    assert preview["windows"] == {"count": 3, "full": 2, "partial_rows": 1}
    assert preview["predictions"] == 9
    assert sum(preview["label_quota"].values()) == 9
    assert preview["estimate"]["wall_seconds"] == 3 * world.scenario["pace"]["window_wall_seconds"]
    scenario = scenario_id(world)
    assert scenario_id(world) == scenario
    initial = create(world, scenario, "initial")
    assert initial.status_code == 201, initial.json()
    body = initial.json()
    assert validate_dto("ReplaySessionView", body).valid
    assert create(world, scenario, "initial").json() == body
    changed = create(world, scenario, "initial", mode="continuous")
    assert changed.status_code == 409 and changed.json()["code"] == "idempotency_conflict"
    assert create(world, scenario).status_code == 409
    first = ReplaySession.objects.get(public_id=body["id"])
    assert first.label_pin["labels_key"] == world.dataset.labels_key
    assert first.scenario_input.manifest["pins"]["image_digest"].startswith("sha256:")
    step(world, first)
    assert [len(call.args[1]) for call in world.scorer.call_args_list] == [3, 1]
    old_ids = set(first.current_window.replay_keys)
    assert old_ids == {str(uuid5(first.public_id, f"row-{i}")) for i in range(4)}
    assert not PredictionRecord.objects.exists()
    freeze_membership(first.current_window, timezone.now())
    assert first.current_window.samples.count() == 4
    first.current_window.verification = {"terminal": True}
    first.current_window.save(update_fields=["verification"])
    tasks.reconcile_replay(first.public_id)
    first.refresh_from_db()
    assert first.state == "paused" and first.cursor == 1
    action(world, first, "stop")
    tasks.reconcile_replay(first.public_id)
    first.refresh_from_db()
    assert first.state == "stopped"
    rerun = create(world, scenario, prior=body["id"]).json()
    assert rerun["run_number"] == 2 and rerun["rerun_of_session_id"] == body["id"]
    assert all(rerun["execution"][field] != body["execution"][field] for field in ("episode_key", "policy_id", "budget_id"))
    second = ReplaySession.objects.get(public_id=rerun["id"])
    step(world, second)
    assert not old_ids.intersection(second.current_window.replay_keys)
    assert PredictionRecord.all_objects.count() == 8


def test_worker_loss_and_duplicate_delivery_resume_with_fencing(world):
    session = ReplaySession.objects.get(public_id=create(world, scenario_id(world)).json()["id"])
    action(world, session, "advance")
    scoring = dataset_replay.scoring_for(session)
    lost = service.claim(scoring.public_id)
    assert service.claim(scoring.public_id) is None
    scoring.lease_expires_at = timezone.now() - timedelta(seconds=1)
    scoring.save(update_fields=["lease_expires_at"])
    tasks.reconcile_replay(session.public_id)
    assert not service.commit(lost, {})
    tasks.reconcile_replay(session.public_id)
    tasks.reconcile_replay(session.public_id)
    assert scoring.samples.count() == 4 and session.windows.count() == 1


def test_stop_during_scoring_discards_batch(world):
    session = ReplaySession.objects.get(public_id=create(world, scenario_id(world)).json()["id"])
    action(world, session, "advance")
    scoring = dataset_replay.scoring_for(session)
    scorer = world.scorer.side_effect

    def interrupt(claim, rows):
        action(world, session, "stop")
        assert session.state == "stopping"
        return scorer(claim, rows)

    world.scorer.side_effect = interrupt
    tasks.reconcile_replay(session.public_id)
    tasks.reconcile_replay(session.public_id)
    session.refresh_from_db()
    assert session.state == "stopped" and session.budget.status == "closed"
    assert not scoring.samples.exists() and not session.windows.exists()


def test_removed_version_ends_session_with_a_reason(world):
    session = ReplaySession.objects.get(public_id=create(world, scenario_id(world)).json()["id"])
    action(world, session, "advance")
    world.version.deletion_requested = True
    world.version.save(update_fields=["deletion_requested"])
    tasks.reconcile_replay(session.public_id)
    session.refresh_from_db()
    assert session.state == "failed"
    assert session.error == "The pinned Version is unavailable."
    assert not world.scorer.called


def test_version_removed_during_prediction_discards_batch(world):
    session = ReplaySession.objects.get(public_id=create(world, scenario_id(world)).json()["id"])
    action(world, session, "advance")
    scoring = dataset_replay.scoring_for(session)
    score = world.scorer.side_effect

    def remove_version(claim, rows):
        world.version.deletion_requested = True
        world.version.save(update_fields=["deletion_requested"])
        return score(claim, rows)

    world.scorer.side_effect = remove_version
    tasks.reconcile_replay(session.public_id)
    tasks.reconcile_replay(session.public_id)
    session.refresh_from_db()
    assert session.state == "failed" and "pinned Version" in session.error
    assert not scoring.samples.exists() and not session.windows.exists()


def test_owner_scope_and_candidate_mode(world, django_user_model):
    scenario = scenario_id(world)
    session = create(world, scenario).json()
    stranger = client_for(setup_owner(django_user_model, "other@example.com"))
    assert scenario_post(world, "preview/", client=stranger).status_code == 404
    assert create(world, scenario, client=stranger).status_code == 404
    assert stranger.get(REPLAYS + session["id"] + "/").status_code == 404
    world.scenario["execution_mode"] = "candidate_only"
    assert any("recipe_published" in row["missing"] for row in scenario_post(world, "preview/").json()["blocked"])
    assert scenario_post(world).status_code == 422


def test_record_only_logs_retrain_without_jobs_and_stop_releases_labels(world, monkeypatch):
    session = ReplaySession.objects.get(public_id=create(world, scenario_id(world)).json()["id"])
    step(world, session)
    window = session.current_window
    freeze_membership(window, timezone.now())
    window.status, window.sealed_at = "sealed", timezone.now()
    window.save(update_fields=["status", "sealed_at"])
    monkeypatch.setattr(policy, "support", lambda *args: True)
    assert policy.collect(world.project, window, timezone.now())
    assert window.decisions.get().action == "retrain"
    assert not world.project.maintenance_runs.exists()
    assert not world.project.training_jobs.exists()
    assert world.version.deployments.count() == 1
    assert world.project.builds.count() == 1

    eligible = window.samples.filter(pool="verify").count()
    assert eligible
    reserve(window, {"purpose": "verify", "round": 1, "count": 1, "expires_at": session.budget.deadline_at}, "verify")
    assert window.label_requests.get().status == "pending"
    action(world, session, "stop")
    tasks.reconcile_replay(session.public_id)
    session.refresh_from_db()
    assert session.state == "stopped" and session.budget.verify_held == 0
    assert window.label_requests.get().status == "cancelled"


def test_auto_paces_after_pause_and_resume(world):
    result = create(world, scenario_id(world), mode="continuous")
    session = ReplaySession.objects.get(public_id=result.json()["id"])
    action(world, session, "start")
    tasks.reconcile_replay(session.public_id)
    tasks.reconcile_replay(session.public_id)
    session.refresh_from_db()
    action(world, session, "pause")
    assert session.state == "pausing"
    window = session.current_window
    window.verification = {"terminal": True}
    window.save(update_fields=["verification"])
    tasks.reconcile_replay(session.public_id)
    session.refresh_from_db()
    assert session.state == "paused" and session.cursor == 1
    action(world, session, "resume")
    tasks.reconcile_replay(session.public_id)
    assert world.scorer.call_count == 2
    session.next_window_at = timezone.now() - timedelta(seconds=1)
    session.save(update_fields=["next_window_at"])
    tasks.reconcile_replay(session.public_id)
    tasks.reconcile_replay(session.public_id)
    assert world.scorer.call_count == 4 and session.windows.count() == 2


def test_feedback_uses_signed_pins_and_a_resend_charges_once(world, settings, monkeypatch):
    settings.RQ1_REPLAY_EVALUATOR_URL = "http://evaluator.invalid/deliver"
    settings.RQ1_REPLAY_EVALUATOR_KEY = "synthetic-test-key"
    world.scenario["label_clock"] = {"mode": "dataset_column"}
    session = ReplaySession.objects.get(public_id=create(world, scenario_id(world)).json()["id"])
    step(world, session)
    window = session.current_window
    freeze_membership(window, timezone.now())
    window.status, window.sealed_at = "sealed", timezone.now()
    window.save(update_fields=["status", "sealed_at"])
    reserve(window, {"purpose": "verify", "round": 1, "count": 1, "expires_at": session.budget.deadline_at}, "verify")

    mock_storage = Mock(bucket="replay-test", **{"presigned_get.return_value": "http://storage.invalid/labels"})
    monkeypatch.setattr(session_feedback, "S3Storage", lambda: mock_storage)
    sent = []

    def resend(project_id, request, payload):
        assert project_id == session.project_id
        assert payload["session_id"] == str(session.public_id)
        assert payload["labels_sha256"] == world.dataset.labels_sha256
        assert payload["label_cutoff"].startswith("1970-01-01")
        item_id = payload["items"][0]["item_id"]
        token = issue_evaluator_token(request)
        for _ in range(2):
            submitted = submit_feedback(request, item_id, "1", f"replay:{item_id}", evaluator_token=token)
            sent.append(submitted)

    monkeypatch.setattr(session_feedback, "_deliver_request", resend)
    tasks.reconcile_replay(session.public_id)
    assert len(sent) == 2 and sent[0] == sent[1]
    assert session.budget.ledger_entries.filter(entry_type="commit").count() == 1


def test_stop_skips_drift_that_has_not_started(world):
    session = ReplaySession.objects.get(public_id=create(world, scenario_id(world)).json()["id"])
    step(world, session)
    window = session.current_window
    window.sample_count = 200
    window.save(update_fields=["sample_count"])
    action(world, session, "stop")
    event = ct_tasks.claim(enqueue(world.project.pk, "analyze-window", window.public_id).pk)
    assert ct_tasks.analyze_window(event, window)
    window.refresh_from_db()
    assert window.drift_run_id is None and window.drift["reason"] == "replay_stopped"


def test_never_mode_allocates_zero_label_quota(world):
    world.scenario["label_clock"] = {"mode": "never"}
    preview = scenario_post(world, "preview/").json()
    assert preview["label_quota"] == {"train": 0, "verify": 0, "gate": 0}
    result = create(world, scenario_id(world))
    assert result.status_code == 201, result.json()
    session = ReplaySession.objects.get(public_id=result.json()["id"])
    assert session.budget.total_quota == 0


def test_scalar_create_body_returns_validation_error(world):
    result = world.client.post(REPLAYS, "null", content_type="application/json")
    assert result.status_code == 400
    assert result.json()["code"] == "validation_failed"


def test_stop_rejects_a_new_reservation_before_reconciliation(world):
    session = ReplaySession.objects.get(public_id=create(world, scenario_id(world)).json()["id"])
    step(world, session)
    window = session.current_window
    freeze_membership(window, timezone.now())
    window.status, window.sealed_at = "sealed", timezone.now()
    window.save(update_fields=["status", "sealed_at"])
    action(world, session, "stop")
    url = f"/api/projects/{world.project.public_id}/ct/evidence-windows/{window.public_id}/label-requests/"
    result = world.client.post(url, {"purpose": "verify", "round": 1, "count": 1,
                                     "expires_at": session.budget.deadline_at.isoformat()},
                               format="json", HTTP_IDEMPOTENCY_KEY="reserve-after-stop")
    assert result.status_code == 409
    assert not window.label_requests.exists()


def test_registration_commit_releases_the_lease_without_task_cleanup(world):
    session = ReplaySession.objects.get(public_id=create(world, scenario_id(world)).json()["id"])
    action(world, session, "advance")
    tasks.reconcile_replay(session.public_id)
    claim, work = tasks.reconcile(session.public_id)
    assert work == "register" and claim.feedback_until
    dataset_replay.register_window(claim)
    session.refresh_from_db()
    assert session.current_window_id is not None
    assert session.feedback_until is None


@pytest.mark.parametrize("mode", ["public", "private"])
@pytest.mark.parametrize("live", [False, True])
@pytest.mark.parametrize("replay", [False, True])
@pytest.mark.parametrize("candidate", [False, True])
def test_independent_plan_access(world, settings, mode, live, replay, candidate):
    from apps.experiments.models import ReplayPlan

    settings.CT_CANDIDATE_ENABLED = True
    settings.TRAINING_BACKEND = settings.BUILD_BACKEND = settings.DEPLOYMENT_BACKEND = settings.CT_GATE_BACKEND = "docker"
    world.project.access_mode = mode
    world.project.save(update_fields=["access_mode"])
    ReplayPlan.objects.filter(name="self-service").update(
        live_ct_enabled=live, replay_enabled=replay, candidate_enabled=candidate,
    )
    data = world.client.get(f"/api/projects/{world.project.public_id}/ct/configuration/access/").json()
    assert data["live_ct"] is live
    assert data["replay"] is replay
    assert data["candidate"] is (candidate and (live or replay))
    if replay:
        created = create(world, scenario_id(world))
        assert created.status_code == 201
        world.project.access_mode = "private" if mode == "public" else "public"
        world.project.save(update_fields=["access_mode"])
        assert world.client.get(REPLAYS).json()["sessions"][0]["id"] == created.json()["id"]
    else:
        assert scenario_post(world).status_code == 404


def test_revoking_replay_stops_paused_session(world):
    from apps.experiments.models import ReplayPlan

    created = create(world, scenario_id(world))
    assert created.status_code == 201
    session = ReplaySession.objects.get(public_id=created.json()["id"])
    session.state = "paused"
    session.save(update_fields=["state"])
    ReplayPlan.objects.filter(name="self-service").update(replay_enabled=False)
    tasks.reconcile_replay(str(session.public_id))
    session.refresh_from_db()
    assert session.state in ("stopping", "stopped", "failed")
    assert session.error == "Replay access revoked."

import uuid
from datetime import timedelta

import pytest
from django.contrib.auth.models import Permission
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone

from apps.ct.models import (
    CTServingPeriod,
    EvidenceWindowSample,
    LabelRequest,
    LabelRequestItem,
)
from apps.deployment.models import Build, Deployment, Endpoint
from apps.deployment.serving.rollout_tasks import _sync_ct_champion
from apps.experiments.tests.test_candidate_replay import candidate_world, world  # noqa: F401
from apps.production.models import PredictionRecord
from common.contracts.validator import checksum


def _make_live_revision(case, *, cutover_mode="manual_approval"):
    revision = case.project.config_revisions.get()
    revision.document["mode"] = "live"
    revision.document["window"]["duration_seconds"] = 3600
    revision.document["cutover"]["mode"] = cutover_mode
    revision.checksum = checksum(revision.document)
    revision.save(update_fields=["document", "checksum"])
    job = revision.baselines.get()
    job.inputs["revision_sha256"] = revision.checksum
    job.save(update_fields=["inputs"])
    return revision


@pytest.mark.django_db
def test_live_baseline_can_advance_through_two_champions(candidate_world):  # noqa: F811
    from types import SimpleNamespace

    from apps.ct import publication
    from apps.ctconfig import baseline

    case = candidate_world
    original = _make_live_revision(case)
    case.session.state = "stopped"
    case.session.save(update_fields=["state"])
    root = f"/api/projects/{case.project.public_id}/ct/configurations/"
    assert case.client.post(f"{root}{original.public_id}/activate-live/", {}, format="json").status_code == 200
    project = case.project
    prior_policy = project.maintenance_policies.get(is_active=True)
    episode = prior_policy.config["episode"]
    prepared = {
        "reference": {"uri": "s3://test/ref.csv", "sha256": "r" * 64, "rows": 6},
        "calibration": {"uri": "s3://test/cal.csv", "sha256": "c" * 64, "rows": 6},
        "reference_errors": {"rows": 6, "errors": 1}, "threshold": 0.5,
        "calibration_version": "candidate-calibration", "atc_threshold": 0.7,
    }
    for index in (1, 2):
        next_version = project.versions.create(version=f"live-candidate-{index}")
        for artifact in case.version.artifacts.all():
            next_version.artifacts.create(
                kind=artifact.kind, name=artifact.name, uri=artifact.uri, checksum=artifact.checksum,
            )
        build = Build.objects.create(project=project, version=next_version, status="ready", backend="docker")
        deployment = Deployment.objects.create(version=next_version, build=build, status="succeeded", backend="docker")
        project.active_deployment = deployment
        project.save(update_fields=["active_deployment"])
        publication.activate_baseline(project, SimpleNamespace(
            decision=SimpleNamespace(policy=prior_policy), candidate=next_version, candidate_id=next_version.pk,
            deployment_id=deployment.pk, candidate_baseline=prepared,
        ))
        current = project.maintenance_policies.get(is_active=True)
        row = project.config_revisions.get(state="published")
        assert row.document["bindings"]["champion_version_id"] == str(next_version.public_id)
        assert current.config["episode"] == episode
        assert not baseline.invalid(row.baselines.get(), project)
        assert project.label_budgets.filter(episode_key=episode).count() == 1
        prior_policy = current


@pytest.mark.django_db
@pytest.mark.parametrize("access_mode", ["public", "private"])
def test_live_ct_activate_deactivate_permission_and_champion_change(world, access_mode):  # noqa: F811
    world.project.access_mode = access_mode
    world.project.save(update_fields=["access_mode"])  # noqa: F811
    rev = _make_live_revision(world, cutover_mode="automatic")
    base = f"/api/projects/{world.project.public_id}/ct/configurations/"

    # Without ct.auto_cutover permission, automatic cutover is blocked (403)
    res_denied = world.client.post(f"{base}{rev.public_id}/activate-live/", {}, format="json")
    assert res_denied.status_code == 403

    # Grant ct.auto_cutover -> activation succeeds
    perm = Permission.objects.get(codename="auto_cutover", content_type__app_label="ct")
    owner = world.project.owner
    owner.user_permissions.add(perm)
    world.client.force_authenticate(user=type(owner).objects.get(pk=owner.pk))

    res_ok = world.client.post(f"{base}{rev.public_id}/activate-live/", {}, format="json")
    assert res_ok.status_code == 200, res_ok.json()
    body = res_ok.json()
    assert body["active"] is True
    assert body["cutover_mode"] == "automatic"
    assert body["episode_key"].startswith("live-")

    # GET live/ reports active
    status_res = world.client.get(f"{base}live/")
    assert status_res.status_code == 200 and status_res.json()["active"] is True

    # Manual Champion change outside CT cutover automatically deactivates live policy
    _sync_ct_champion(world.project, invalidate_baselines=True)
    after_change = world.client.get(f"{base}live/").json()
    assert after_change["active"] is False
    assert after_change["deactivated_reason"] == "champion_changed"

    # Re-activate with manual_approval after baseline refresh, then owner deactivate
    rev_manual = _make_live_revision(world, cutover_mode="manual_approval")
    job = rev_manual.baselines.get()
    job.state = "ready"
    job.save(update_fields=["state"])
    assert world.client.post(f"{base}{rev_manual.public_id}/activate-live/", {}, format="json").status_code == 200
    deact = world.client.post(f"{base}live/deactivate/", {}, format="json")
    assert deact.status_code == 200
    assert deact.json()["active"] is False and deact.json()["deactivated_reason"] == "owner_paused"


@pytest.mark.django_db
def test_live_labeling_inbox_export_and_bulk_csv_feedback_upload(world):  # noqa: F811
    rev = _make_live_revision(world, cutover_mode="manual_approval")
    base = f"/api/projects/{world.project.public_id}/ct/"
    assert world.client.post(f"{base}configurations/{rev.public_id}/activate-live/", {}, format="json").status_code == 200

    from apps.ct.evidence import create_window

    policy = world.project.maintenance_policies.get(is_active=True)
    budget = world.project.label_budgets.get(episode_key=policy.config["episode"])
    now = timezone.now()
    window = create_window(policy, budget, world.version.pk, now - timedelta(hours=1), now)
    window.status = "sealed"
    window.save(update_fields=["status"])

    def make_pred(replay_session_id=None):
        return PredictionRecord.all_objects.create(
            project=world.project, model_version=world.version, observed_at=now,
            features={"f1": 1.0}, prediction="1", positive_class_probability=0.8,
            class_mapping={"0": "no", "1": "yes"}, replay_session_id=replay_session_id,
        )

    p1, p2, p_late = make_pred(), make_pred(), make_pred()
    # Replay prediction must stay excluded from live inbox
    make_pred(replay_session_id=uuid.uuid4())
    # Foreign prediction ID (non-existent in this project)
    foreign_pid = str(uuid.uuid4())

    s1 = EvidenceWindowSample.objects.create(window=window, prediction=p1, pool="verify", randomized_rank=1)
    s2 = EvidenceWindowSample.objects.create(window=window, prediction=p2, pool="verify", randomized_rank=2)
    s_late = EvidenceWindowSample.objects.create(window=window, prediction=p_late, pool="train", randomized_rank=3)

    req_open = LabelRequest.objects.create(
        window=window, budget=budget, purpose="verify", seed=1701, request_round=1,
        requested_count=2, expires_at=now + timedelta(hours=2), idempotency_key=f"{window.public_id}:v1",
    )
    LabelRequestItem.objects.create(request=req_open, window_sample=s1, status="reserved")
    LabelRequestItem.objects.create(request=req_open, window_sample=s2, status="reserved")
    budget.verify_held = 2
    budget.save(update_fields=["verify_held"])

    req_expired = LabelRequest.objects.create(
        window=window, budget=budget, purpose="train", seed=1701, request_round=1,
        requested_count=1, status="expired", expires_at=now - timedelta(minutes=5),
        idempotency_key=f"{window.public_id}:t1",
    )
    LabelRequestItem.objects.create(request=req_expired, window_sample=s_late, status="released")

    # 1. GET labeling-inbox/ returns only the 2 pending live items
    inbox_res = world.client.get(f"{base}labeling-inbox/?status=reserved")
    assert inbox_res.status_code == 200
    inbox_data = inbox_res.json()
    assert inbox_data["counts"] == {"pending": 2, "revealed": 0, "expired": 1}
    assert {row["prediction_id"] for row in inbox_data["results"]} == {str(p1.public_id), str(p2.public_id)}

    # 2. Export CSV template
    csv_res = world.client.get(f"{base}labeling-inbox/?download=csv")
    assert csv_res.status_code == 200
    csv_text = csv_res.content.decode("utf-8")
    assert "prediction_id,purpose,window_id,predicted_at,expires_at,label" in csv_text
    assert str(p1.public_id) in csv_text and str(p2.public_id) in csv_text

    # 3. Upload CSV feedback with all 5 cases (key "1", class name "no", duplicate, late, invalid, not_found)
    upload_csv = "\n".join([
        "prediction_id,label",
        f"{p1.public_id},1",
        f"{p2.public_id},no",
        f"{p1.public_id},1",
        f"{p_late.public_id},yes",
        f"{p2.public_id},unknown_class",
        f"{foreign_pid},1",
        "not-a-uuid,1",
    ]).encode("utf-8")
    uploaded = SimpleUploadedFile("feedback.csv", upload_csv, content_type="text/csv")
    up_res = world.client.post(
        f"{base}feedback/upload/", {"file": uploaded}, format="multipart",
        HTTP_IDEMPOTENCY_KEY="csv-batch-1",
    )
    assert up_res.status_code == 200, up_res.json()
    summary = up_res.json()
    assert summary["total_rows"] == 7
    assert summary["accepted"] == 2
    assert summary["duplicate"] == 2  # second p1 + second p2 (duplicate in file)
    assert summary["late"] == 1
    assert summary["not_found"] == 1
    assert summary["invalid"] == 1

    budget.refresh_from_db()
    assert budget.verify_used == 2 and budget.verify_held == 0
    req_open.refresh_from_db()
    assert req_open.status == "fulfilled"


@pytest.mark.django_db
@pytest.mark.parametrize("access_mode", ["public", "private"])
def test_live_maintenance_run_approve_and_rollback(candidate_world, monkeypatch, access_mode):  # noqa: F811
    from apps.experiments.models import ReplayPlan

    candidate_world.project.access_mode = access_mode
    candidate_world.project.save(update_fields=["access_mode"])
    ReplayPlan.objects.filter(name="self-service").update(replay_enabled=False, candidate_enabled=True)
    from apps.ct import policy as ct_policy
    from apps.ct import publication

    rev = _make_live_revision(candidate_world, cutover_mode="manual_approval")
    base = f"/api/projects/{candidate_world.project.public_id}/ct/"
    # Close active replay session from candidate_world fixture so live CT can activate
    candidate_world.session.state = "stopped"
    candidate_world.session.save(update_fields=["state"])
    assert candidate_world.client.post(f"{base}configurations/{rev.public_id}/activate-live/", {}, format="json").status_code == 200

    from apps.ct.evidence import create_window

    live_pol = candidate_world.project.maintenance_policies.get(is_active=True)
    budget = candidate_world.project.label_budgets.get(episode_key=live_pol.config["episode"])
    now = timezone.now()
    window = create_window(live_pol, budget, candidate_world.version.pk, now - timedelta(hours=1), now)
    window.status = "sealed"
    window.save(update_fields=["status"])
    decision = ct_policy.record(window, "retrain", "label_requirements_met")
    champion_dep = candidate_world.project.active_deployment
    cand_ver = candidate_world.project.versions.create(version="live-cand-v2")
    cand_build = Build.objects.create(project=candidate_world.project, version=cand_ver, status="ready", backend="docker")
    cand_dep = Deployment.objects.create(version=cand_ver, build=cand_build, status="succeeded", backend="docker", is_staging=True)
    Endpoint.objects.create(deployment=cand_dep, internal_url="http://live-cand:5001")

    run = candidate_world.project.maintenance_runs.create(
        decision=decision, expected_champion=candidate_world.version, expected_deployment=champion_dep,
        build=cand_build, candidate=cand_ver, deployment=cand_dep, state="awaiting_update",
        deadline_at=now + timedelta(hours=2), recipe={"revision_id": str(rev.public_id)},
    )
    from apps.ct.models import EvaluationGate

    EvaluationGate.objects.create(
        run=run, champion=candidate_world.version, candidate=cand_ver,
        gate_snapshot=candidate_world.project.dataset_snapshots.first(), status="pass",
        metric_name="balanced_accuracy", champion_value=0.7, candidate_value=0.8, delta=0.1, margin=0.05,
    )

    detail = candidate_world.client.get(f"{base}maintenance-runs/{run.public_id}/").json()
    assert detail["can_approve"] is True and detail["can_reject"] is True

    app_res = candidate_world.client.post(f"{base}maintenance-runs/{run.public_id}/approve/", {}, format="json")
    assert app_res.status_code == 200, app_res.json()
    assert app_res.json()["approval"] is not None

    # Simulate verifying_cutover -> manual rollback
    run.refresh_from_db()
    run.previous_deployment = champion_dep
    run.state = "verifying_cutover"
    run.save(update_fields=["previous_deployment", "state"])
    candidate_world.project.active_deployment = cand_dep
    candidate_world.project.save(update_fields=["active_deployment"])

    monkeypatch.setattr(publication, "runtime_healthy", lambda dep: True)
    monkeypatch.setattr("apps.deployment.serving.rollout_tasks.claim_deployment_stop", lambda proj, dep: None)
    monkeypatch.setattr(publication, "enqueue", lambda *args, **kwargs: None)

    rb_res = candidate_world.client.post(f"{base}maintenance-runs/{run.public_id}/rollback/", {}, format="json")
    assert rb_res.status_code == 200, rb_res.json()
    assert rb_res.json()["state"] == "rolled_back"
    assert rb_res.json()["manual_rollback"]["mode"] == "instant"


@pytest.mark.django_db
def test_revoking_live_access_closes_active_policy_and_budget(world):  # noqa: F811
    from apps.ct.tasks import scan_ct
    from apps.experiments.models import ReplayPlan

    rev = _make_live_revision(world)
    url = f"/api/projects/{world.project.public_id}/ct/configurations/{rev.public_id}/activate-live/"
    assert world.client.post(url, {}, format="json").status_code == 200
    policy = world.project.maintenance_policies.get(is_active=True)
    ReplayPlan.objects.filter(name="self-service").update(live_ct_enabled=False)
    scan_ct()
    policy.refresh_from_db()
    assert not policy.is_active
    assert policy.config["deactivated_reason"] == "live_access_revoked"
    assert world.project.label_budgets.get(episode_key=policy.config["episode"]).status == "closed"
    assert world.client.post(url, {}, format="json").status_code == 404


@pytest.mark.django_db
def test_reactivating_live_ct_hands_the_serving_period_to_the_new_policy(world):  # noqa: F811
    rev = _make_live_revision(world)
    url = f"/api/projects/{world.project.public_id}/ct/configurations/{rev.public_id}/activate-live/"
    assert world.client.post(url, {}, format="json").status_code == 200
    old = world.project.maintenance_policies.get(is_active=True)
    assert world.client.post(url, {}, format="json").status_code == 200
    new = world.project.maintenance_policies.get(is_active=True)
    assert new.pk != old.pk
    current = CTServingPeriod.objects.get(policy__project=world.project, ends_at__isnull=True)
    assert current.policy_id == new.pk
    assert old.serving_periods.get().ends_at <= current.starts_at


@pytest.mark.django_db
@pytest.mark.parametrize("stop", ["pause", "champion_change"])
def test_stopping_live_ct_closes_its_serving_period(world, stop):  # noqa: F811
    rev = _make_live_revision(world)
    base = f"/api/projects/{world.project.public_id}/ct/configurations/"
    assert world.client.post(f"{base}{rev.public_id}/activate-live/", {}, format="json").status_code == 200
    periods = CTServingPeriod.objects.filter(policy__project=world.project)
    assert periods.get().ends_at is None
    if stop == "pause":
        assert world.client.post(f"{base}live/deactivate/", {}, format="json").status_code == 200
    else:
        _sync_ct_champion(world.project)
    assert periods.get().ends_at is not None


@pytest.mark.django_db
def test_revocation_found_while_materializing_keeps_the_budget_deadline(world):  # noqa: F811
    from apps.ct.evidence import materialize_period
    from apps.experiments.models import ReplayPlan

    rev = _make_live_revision(world)
    url = f"/api/projects/{world.project.public_id}/ct/configurations/{rev.public_id}/activate-live/"
    assert world.client.post(url, {}, format="json").status_code == 200
    period = CTServingPeriod.objects.get(policy__project=world.project)
    deadline = period.starts_at
    period.budget.deadline_at = deadline
    period.budget.save(update_fields=["deadline_at"])
    ReplayPlan.objects.filter(name="self-service").update(live_ct_enabled=False)
    materialize_period(period.pk, timezone.now() + timedelta(seconds=5))
    period.refresh_from_db()
    assert period.ends_at == deadline
    assert period.next_scan_at is None

from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

import pytest
from django.utils import timezone

from apps.ct import argo_gate, gate, pipeline, policy, publication
from apps.ct.labeling import enqueue, submit_feedback
from apps.ct.models import DatasetSnapshot, EvaluationGate, Feedback, MaintenanceRun
from apps.ct.tasks import claim
from apps.deployment.models import Build, Deployment, Endpoint
from apps.deployment.serving.rollout_tasks import _mark_deployment_succeeded
from apps.registry.models import RegistryAlias

from . import test_core

case = test_core.case


def setup(case):
    project, champion, window = case.project, case.champion, case.window
    build = Build.objects.create(project=project, version=champion, status="ready")
    deployment = Deployment.objects.create(version=champion, build=build, status="succeeded")
    project.active_deployment = deployment
    project.save(update_fields=["active_deployment"])
    config = {
        **window.policy.config, "model": "diabetes-logreg", "mode": "replay", "window_seconds": 900,
        "episode": case.budget.episode_key, "champion_pk": champion.pk, "automation_recipe": {"files": {}},
        "reference_errors": {"rows": 20_000, "errors": 0},
        "pilot_model": {"audit_k": 1, "window_size": 40, "m1": 5, "m2": 3,
                        "min_positive_labels": 1, "delta_harm": .02, "delta_keep": .005, "tau_disagree": 1,
                        "retrain": {"rows": 2, "positives": 1}, "gate": {"rows": 2, "positives": 1},
                        "champion": {"feature_schema_sha256": "abc"}},
        "operations": {"previous_deployment_retention_seconds": 600, "recovery_timeout_seconds": 120},
    }
    window.policy.config = config
    window.policy.save(update_fields=["config"])
    return deployment


def make_candidate(case, old):
    candidate = case.project.versions.create(version="2")
    build = Build.objects.create(project=case.project, version=candidate, status="ready")
    staging = Deployment.objects.create(version=candidate, build=build, is_staging=True, status="deploying")
    Endpoint.objects.create(deployment=staging, public_url="", internal_url="http://fixture:5001")
    assert _mark_deployment_succeeded(staging)
    case.project.refresh_from_db()
    assert case.project.active_deployment_id == old.pk
    decision = policy.record(case.window, "retrain", "fixture")
    run = MaintenanceRun.objects.create(
        project=case.project, decision=decision, expected_champion=case.champion, expected_deployment=old,
        build=build, candidate=candidate, deployment=staging, state="awaiting_update",
        candidate_baseline={
            "threshold": .7, "calibration_version": "new", "atc_threshold": .68, "reference_errors": {"rows": 2, "errors": 0},
            "reference": {"uri": "s3://bucket/ref", "sha256": "ref", "rows": 2},
            "calibration": {"uri": "s3://bucket/cal", "sha256": "cal", "rows": 2},
        },
    )
    EvaluationGate.objects.create(
        run=run, candidate=candidate, champion=case.champion, gate_snapshot=case.window.reference_snapshot,
        status="pass",
    )
    return run


def claimed(case, kind, identifier):
    event = enqueue(case.project.pk, kind, identifier)
    return claim(event.pk)


@pytest.mark.django_db
def test_argo_gate_observation_is_scoped_and_terminal(case, client):
    run = make_candidate(case, setup(case))
    attempt = run.step_attempts.create(
        step="gate", attempt_number=1, backend="argo", idempotency_key=f"{run.public_id}/gate/1",
    )
    endpoint = f"/internal/executions/ct-gate/{attempt.public_id}/observations/"
    uid = str(uuid4())
    digest = "a" * 64

    def deliver(status, workflow_uid=uid, purpose="observe"):
        return client.post(endpoint, {"status": status, "workflow_uid": workflow_uid, "sha256": digest},
                           content_type="application/json",
                           HTTP_AUTHORIZATION=f"Bearer {argo_gate._token(attempt, purpose)}")

    assert deliver("running", purpose="spec").status_code == 403
    assert deliver("running").json()["status"] == "accepted"
    assert deliver("completed", str(uuid4())).json()["status"] == "ignored"
    assert deliver("completed").json()["status"] == "accepted"
    assert deliver("running").json()["status"] == "ignored"
    attempt.refresh_from_db()
    verified = {"status": "scored"}
    with patch("apps.ct.gate.read_result", return_value=verified) as verify:
        assert argo_gate.inspect_or_dispatch(run, attempt, None) == (uid, verified, digest)
        verify.assert_called_once_with(run, attempt, None, digest)

    with patch("apps.ct.argo_gate._observe") as observe:
        assert gate.remove(run, attempt) is False
        observe.assert_called_once_with(run, attempt, stop_requested=True)
    assert deliver("stopped").status_code == 403
    assert deliver("stopped", purpose="stop").json()["status"] == "accepted"
    attempt.refresh_from_db()
    assert gate.remove(run, attempt) is True


@pytest.mark.django_db
def test_staging_cutover_keeps_previous_runtime_and_rotates_baseline(case):
    old = setup(case)
    run = make_candidate(case, old)
    event = claimed(case, "maintenance", run.public_id)
    assert publication.cutover(event, run) is False
    run.refresh_from_db()
    old.refresh_from_db()
    assert run.previous_deployment_id == old.pk and old.status == "succeeded"
    assert run.state == "verifying_cutover"
    assert RegistryAlias.objects.get(project=case.project, name="champion").version_id == run.candidate_id
    assert publication.apply_observation(event, run, True, False) is False
    run.step_attempts.filter(step="verify_runtime").update(started_at=timezone.now() - timedelta(seconds=601))
    assert publication.apply_observation(event, run, True, False)
    run.refresh_from_db()
    old.refresh_from_db()
    active = case.project.maintenance_policies.get(is_active=True)
    assert run.state == "applied" and old.status == "stopped"
    assert active.config["champion_pk"] == run.candidate_id
    assert active.config["calibration_version"] == "new"
    assert case.project.label_budgets.count() == 1
    assert DatasetSnapshot.objects.filter(project=case.project, manifest_uri="s3://bucket/ref").exists()


@pytest.mark.django_db
@pytest.mark.parametrize("manual", [False, True])
def test_unhealthy_candidate_rolls_back_only_while_still_active(case, manual):
    old = setup(case)
    run = make_candidate(case, old)
    event = claimed(case, "maintenance", run.public_id)
    publication.cutover(event, run)
    MaintenanceRun.objects.filter(pk=run.pk).update(unhealthy_since=timezone.now() - timedelta(seconds=121))
    replacement = None
    if manual:
        replacement = Deployment.objects.create(version=case.champion, build=old.build, status="succeeded")
        type(case.project).objects.filter(pk=case.project.pk).update(active_deployment=replacement)
    publication.apply_observation(event, run, False, True)
    run.refresh_from_db()
    case.project.refresh_from_db()
    assert case.project.active_deployment_id == (replacement or old).pk
    assert run.state == ("superseded" if manual else "rolled_back")


@pytest.mark.django_db
def test_gate_fail_or_manual_rollout_cannot_publish(case):
    old = setup(case)
    run = make_candidate(case, old)
    event = claimed(case, "maintenance", run.public_id)
    EvaluationGate.objects.filter(run=run).update(status="fail")
    assert publication.cutover(event, run) is True
    case.project.refresh_from_db()
    assert case.project.active_deployment_id == old.pk
    run.refresh_from_db()
    assert run.state == "failed"


@pytest.mark.django_db
def test_policy_reserves_feedback_and_holds_when_train_gate_support_is_missing(case):
    setup(case)
    test_core.seal(case)
    event = claimed(case, "evaluate-window", case.window.public_id)
    assert policy.evaluate(event, case.window) is False
    request = case.window.label_requests.get(purpose="verify")
    for index, item in enumerate(request.items.all()):
        submit_feedback(request, item.public_id, "1" if index < 3 else "0", f"label-{index}")
    assert policy.evaluate(event, case.window) is False
    assert case.window.decisions.last().action in {"hold", "request_labels"}
    assert case.project.maintenance_runs.count() == 0


@pytest.mark.django_db
def test_record_only_records_retrain_without_queuing_maintenance(case):
    setup(case)
    case.window.policy.config["execution_mode"] = "record_only"
    labels = [SimpleNamespace(true_label=value) for value in ("0", "1")]
    with patch("apps.ct.policy.label_rows", side_effect=[labels, labels, Feedback.objects.none()]):
        assert policy.collect(case.project, case.window, case.now)
    assert case.window.decisions.get().action == "retrain"
    assert not case.project.maintenance_runs.exists()
    assert not case.project.ct_outbox_events.filter(kind="maintenance").exists()


@pytest.mark.django_db
@pytest.mark.parametrize("remaining, rounds", [(19, 1), (20, 1), (21, 2)])
def test_replay_second_round_needs_time_after_first_review(case, remaining, rounds):
    setup(case)
    case.budget.total_quota = case.budget.verify_quota = 8
    case.budget.save()
    test_core.seal(case)
    case.window.verification = {"replay_remaining": remaining}
    case.window.save()
    event = claimed(case, "evaluate-window", case.window.public_id)
    assert not policy.evaluate(event, case.window)
    request = case.window.label_requests.get()
    for item in request.items.all():
        submit_feedback(request, item.public_id, "0", f"label-{item.pk}")
    policy.evaluate(event, case.window)
    assert case.window.label_requests.count() == rounds
    if rounds == 1:
        assert case.window.decisions.last().reason_code == "second_round_unavailable"


@pytest.mark.django_db
def test_replay_collects_by_seeded_rank_across_sealed_windows(case):
    setup(case)
    first = case.window
    second = test_core.create_window(
        first.policy, case.budget, case.champion.pk, first.ends_at, first.ends_at + timedelta(minutes=1),
    )
    # Seed 1701 ranks train keys 24, 57, 43, and gate keys 54, 33, 59.
    for window, train_keys, gate_keys in ((first, ["57", "43"], ["33", "59"]), (second, ["24"], ["54"])):
        window.status = "sealed"
        window.sealed_at = case.now
        window.verification = {"confirmed_at": case.now.isoformat()}
        window.save()
        for pool, keys in (("train", train_keys), ("gate", gate_keys)):
            for rank, key in enumerate(keys, 1):
                window.samples.create(
                    prediction=test_core.prediction(case, observed=window.starts_at),
                    pool=pool, sample_key=key, randomized_rank=rank,
                )
    for _ in range(2):
        assert not policy.collect(case.project, second, case.now)
    for pool, expected in (("train", {"24", "57"}), ("gate", {"54", "33"})):
        requests = case.budget.requests.filter(purpose=pool)
        assert set(requests.values_list("items__window_sample__sample_key", flat=True)) == expected
        assert requests.count() == 2
        for request in requests:
            for item in request.items.all():
                submit_feedback(request, item.public_id, "0", f"label-{item.pk}")
    second.refresh_from_db()
    assert policy.collect(case.project, second, case.now)
    assert second.decisions.last().reason_code == "insufficient_train_or_gate_labels"
    assert not case.project.maintenance_runs.exists()


@pytest.mark.django_db
def test_run_reuses_job_identity_when_delivery_repeats(case):
    old = setup(case)
    decision = policy.record(case.window, "retrain", "fixture")
    run = MaintenanceRun.objects.create(
        project=case.project, expected_champion=case.champion, expected_deployment=old, decision=decision,
        deadline_at=timezone.now() + timedelta(hours=2),
    )
    event = claimed(case, "maintenance", run.public_id)
    assert pipeline.advance(event) is False
    with patch("apps.ct.pipeline.prepare_training", return_value=False) as prepare:
        assert pipeline.advance(event) is False
    run.refresh_from_db()
    assert run.training_job.run_key
    assert prepare.call_args.args[1].training_job_id == run.training_job_id
    assert case.project.training_jobs.count() == 1


def test_gate_margin_and_historical_guardrails_are_both_required():
    limits = {
        "minimum_primary_improvement": .01, "historical_max_primary_loss": .01,
        "historical_max_recall_loss": .03, "historical_max_brier_increase": .01,
    }
    expected = {"primary": .6, "recall": .7, "fnr": .3, "brier": .2}
    outcome = {
        "status": "scored",
        "gate": {"champion": expected, "candidate": {**expected, "primary": .61}},
        "historical_holdout": {"champion": expected, "candidate": expected.copy()},
    }
    assert gate.verdict(outcome, limits)[0] == "pass"
    outcome["historical_holdout"]["candidate"].update(recall=.66, fnr=.34)
    assert gate.verdict(outcome, limits) == ("fail", "historical_max_recall_loss")
    assert gate.verdict({"status": "hold", "reason": "insufficient_gate_support"}, limits)[0] == "hold"

import hashlib
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from django.db import close_old_connections, connection, transaction
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from apps.catalog.models import ModelProject
from apps.ct.evidence import create_window, late_predictions, materialize_period, seal_window, sync_champion
from apps.ct.labeling import gate_labels, release, reserve, submit_feedback, verification_labels
from apps.ct.models import CTServingPeriod, DatasetSnapshot, LabelBudget, LabelRequest, MaintenancePolicy
from apps.ct.tasks import analyze_window, claim
from apps.production.models import PredictionRecord
from common.api.exceptions import Conflict
from ct_statistics import atc_error, cbpe_error, fit_atc, newcombe, pool_and_rank


@pytest.fixture
def case(django_user_model, settings):
    settings.CT_ENABLED = True
    owner = django_user_model.objects.create_user("ct@example.com", "password")
    project = ModelProject.objects.create(owner=owner, name="CT")
    champion = project.versions.create(version="1")
    ref = DatasetSnapshot.objects.create(
        project=project, role="reference", manifest_uri="s3://test/ref.csv",
        manifest_checksum="a" * 64, schema_checksum="b" * 64,
    )
    policy = MaintenancePolicy.objects.create(
        project=project, version=1, policy_kind="b4", checksum="fixture", is_active=True,
        config={
            "threshold": .8, "atc_threshold": .7, "calibration_id": "fixture",
            "reference_pk": ref.pk, "features": ["x"], "calibration_version": "calibration-A",
            "class_mapping": {"0": "negative", "1": "positive"},
            "pool_percent": {"verify": 60, "train": 20, "gate": 20},
            "grace_seconds": 20, "drift_min_samples": 1,
        },
    )
    now = timezone.now()
    end = now - timedelta(minutes=2)
    budget = LabelBudget.objects.create(
        project=project, episode_key="episode-test", seed=1701, deadline_at=now + timedelta(hours=1),
        total_quota=5, verify_quota=5, train_quota=2, gate_quota=2,
    )
    window = create_window(policy, budget, champion.pk, end - timedelta(minutes=10), end)
    return SimpleNamespace(project=project, champion=champion, budget=budget, window=window, now=now)


class ObjectStore:
    def __init__(self):
        self.objects = {}
        self.fail = False

    def put(self, key, value, _type):
        if self.fail:
            raise TimeoutError
        self.objects[key] = value
        return SimpleNamespace(uri=key)

    def compute_sha256(self, key):
        return hashlib.sha256(self.objects[key]).hexdigest()


def prediction(case, *, observed=None, created=None, **kwargs):
    row = PredictionRecord.objects.create(
        project=case.project, model_version=case.champion, observed_at=observed or case.window.starts_at,
        features={"x": 8, "target": "do not export"}, prediction="negative",
        positive_class_probability=.72, class_mapping={"0": "negative", "1": "positive"},
        calibration_version="calibration-A", decision_threshold=.8, **kwargs,
    )
    PredictionRecord.objects.filter(pk=row.pk).update(created_at=created or case.window.freeze_at)
    return row


def seal(case, n=40):
    for _ in range(n):
        prediction(case)
    event = claim(case.project.ct_outbox_events.get(kind="seal-window").pk)
    store = ObjectStore()
    seal_window(event, case.window, store, case.now)
    case.window.refresh_from_db()
    return store


@pytest.mark.django_db
def test_seal_freezes_membership_across_failed_storage_and_late_events(case):
    included = prediction(case)
    prediction(case, observed=case.window.ends_at)
    prediction(case, created=case.window.freeze_at + timedelta(microseconds=1))
    event = claim(case.project.ct_outbox_events.get(kind="seal-window").pk)
    store = ObjectStore()
    store.fail = True
    with pytest.raises(TimeoutError):
        seal_window(event, case.window, store, case.now)
    new_after_freeze = prediction(case, created=case.window.freeze_at - timedelta(seconds=1))
    store.fail = False
    seal_window(event, case.window, store, case.now)
    case.window.refresh_from_db()
    assert case.window.sample_count == 1
    assert case.window.samples.get().prediction == included
    assert late_predictions(case.window).count() == 2
    assert late_predictions(case.window).filter(pk=new_after_freeze.pk).exists()
    key = case.window.prediction_manifest_uri
    assert b"do not export" not in store.objects[key]
    assert store.compute_sha256(key) == case.window.prediction_manifest_checksum
    assert case.window.estimator["cbpe_error"] == .72
    assert case.window.estimator["atc_error"] == 0.
    assert not claim(event.pk)


@pytest.mark.django_db
def test_label_budget_feedback_release_and_idempotency(case):
    seal(case)
    values = {"purpose": "verify", "count": 3, "round": 1, "expires_at": case.budget.deadline_at}
    reserved = reserve(case.window, values, "reserve")
    assert reserve(case.window, values, "reserve") == reserved
    with pytest.raises(Conflict):
        reserve(case.window, {**values, "count": 4}, "reserve")
    request = LabelRequest.objects.get(public_id=reserved["id"])
    item = request.items.first()
    result = submit_feedback(request, item.public_id, "1", "feedback")
    assert submit_feedback(request, item.public_id, "1", "feedback") == result
    with pytest.raises(Conflict):
        submit_feedback(request, item.public_id, "0", "feedback")
    assert release(request, key="cancel")["status"] == "cancelled"
    assert release(request, key="cancel")["status"] == "cancelled"
    case.budget.refresh_from_db()
    assert (case.budget.verify_held, case.budget.verify_used) == (0, 1)
    assert dict(case.budget.ledger_entries.values_list("entry_type", "units")) == {
        "reserve": 3, "commit": 1, "release": 2,
    }
    assert list(verification_labels(case.window).values_list("true_label", flat=True)) == ["1"]
    assert not gate_labels(case.window).exists()


def jwt_client(user):
    return APIClient(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")


@pytest.mark.django_db
def test_owner_and_evaluator_permissions_and_expiry(case, django_user_model):
    seal(case)
    owner = jwt_client(case.project.owner)
    stranger = jwt_client(django_user_model.objects.create_user("other@example.com", "password"))
    root = f"/api/projects/{case.project.public_id}/ct/"
    assert stranger.get(root + "evidence-windows/").status_code == 404
    response = owner.post(
        root + f"evidence-windows/{case.window.public_id}/label-requests/",
        {"purpose": "verify", "count": 2, "round": 1, "expires_at": case.budget.deadline_at.isoformat()},
        format="json", HTTP_IDEMPOTENCY_KEY="reserve",
    )
    assert response.status_code == 201, response.data
    row = response.json()
    request_id = row["id"]
    token_path = root + f"label-requests/{request_id}/evaluator-token/"
    assert stranger.post(token_path).status_code == 404
    token = owner.post(token_path).json()["token"]
    assert token not in LabelRequest.objects.get(public_id=request_id).evaluator_token_hash
    evaluator = APIClient(HTTP_AUTHORIZATION=f"Bearer {token}")
    payload = {"item_id": row["items"][0]["id"], "label": "1"}
    endpoint = f"/internal/ct/label-requests/{request_id}/feedback/"
    assert evaluator.post(endpoint, payload, format="json", HTTP_IDEMPOTENCY_KEY="first").status_code == 201
    LabelRequest.objects.filter(public_id=request_id).update(expires_at=timezone.now() - timedelta(seconds=1))
    assert evaluator.post(endpoint, payload, format="json", HTTP_IDEMPOTENCY_KEY="first").status_code == 403
    row = LabelRequest.objects.get(public_id=request_id)
    assert release(row)["status"] == "expired"
    endpoint = root + f"label-requests/{request_id}/feedback/"
    assert owner.post(endpoint, payload, format="json", HTTP_IDEMPOTENCY_KEY="first").status_code == 201
    second = {**payload, "item_id": str(row.items.get(status="released").public_id)}
    assert owner.post(endpoint, second, format="json", HTTP_IDEMPOTENCY_KEY="second").status_code == 409


@pytest.mark.django_db
def test_evidently_run_uses_frozen_input_and_is_created_once(case):
    seal(case)
    event = claim(case.project.ct_outbox_events.get(kind="analyze-window").pk)
    assert analyze_window(event, case.window) is False
    assert analyze_window(event, case.window) is False
    case.window.refresh_from_db()
    run = case.window.drift_run
    assert run.monitor.ct_managed and not run.monitor.is_active
    assert run.current_data_uri == case.window.prediction_manifest_uri
    assert run.monitor.runs.count() == 1
    run.status, run.has_drift, run.summary = "completed", True, {"evidently_version": "test"}
    run.save(update_fields=["status", "has_drift", "summary"])
    assert analyze_window(event, case.window)
    assert case.window.drift["has_drift"] is True


@pytest.mark.django_db
def test_live_period_stops_at_champion_change(case, monkeypatch):
    from apps.deployment.models import Build, Deployment

    project, champion, policy = case.project, case.champion, case.window.policy
    policy.config.update(
        mode="live", champion_pk=champion.pk, episode=case.budget.episode_key, window_seconds=900,
    )
    policy.save(update_fields=["config"])
    deployment = Deployment.objects.create(
        version=champion, build=Build.objects.create(project=project, version=champion), status="succeeded",
    )
    project.active_deployment = deployment
    project.save(update_fields=["active_deployment"])
    started = case.now
    switched = started + timedelta(minutes=16)
    monkeypatch.setattr("apps.ct.evidence.timezone.now", lambda: started)
    with transaction.atomic():
        sync_champion(project)
    period = CTServingPeriod.objects.get(policy=policy)
    monkeypatch.setattr("apps.ct.evidence.timezone.now", lambda: switched)
    project.active_deployment = None
    project.save(update_fields=["active_deployment"])
    with transaction.atomic():
        sync_champion(project)
    materialize_period(period.pk, switched)
    windows = list(policy.evidence_windows.filter(starts_at__gte=started).order_by("starts_at"))
    assert windows[0].starts_at == started
    assert windows[-1].ends_at == switched
    assert all(a.ends_at == b.starts_at for a, b in zip(windows, windows[1:], strict=False))
    assert all(window.champion_id == champion.pk for window in windows)


@pytest.mark.django_db
def test_failed_ledger_write_rolls_back_and_retry_can_commit(case, monkeypatch):
    seal(case)
    from apps.ct import labeling

    values = {"purpose": "verify", "count": 1, "round": 1, "expires_at": case.budget.deadline_at}
    original = labeling.ledger

    def fail(*args, **kwargs):
        raise RuntimeError("simulated commit error")

    monkeypatch.setattr(labeling, "ledger", fail)
    with pytest.raises(RuntimeError):
        reserve(case.window, values, "retry")
    case.budget.refresh_from_db()
    assert case.budget.verify_held == 0
    assert not case.window.label_requests.exists()
    monkeypatch.setattr(labeling, "ledger", original)
    assert reserve(case.window, values, "retry")["status"] == "pending"


@pytest.mark.django_db
def test_project_cleanup_waits_for_closing_writer_and_cascades_ct(case, monkeypatch):
    from apps.catalog.projects.deletion import finalize_project_deletion, run_project_cleanup
    from apps.ct.models import CTOutboxEvent

    event = claim(case.project.ct_outbox_events.get(kind="seal-window").pk)
    case.project.deletion_state = "deleting"
    case.project.save(update_fields=["deletion_state"])
    assert run_project_cleanup(case.project)["waiting_for_stop"]
    assert not claim(event.pk)
    CTOutboxEvent.objects.filter(pk=event.pk).update(lease_until=case.now - timedelta(seconds=1))
    monkeypatch.setattr("infrastructure.redis.redis_client", lambda: Mock())
    monkeypatch.setattr("apps.catalog.projects.deletion.invalidate_model_server_cache", lambda _version: None)
    storage = Mock()
    project_id = case.project.pk
    finalize_project_deletion(case.project, storage=storage)
    assert not ModelProject.objects.filter(pk=project_id).exists()
    assert not CTOutboxEvent.objects.filter(pk=event.pk).exists()
    assert storage.delete_prefix.call_count == 2


@pytest.mark.django_db(transaction=True)
def test_20_concurrent_postgres_reservations(case):
    if connection.vendor != "postgresql":
        pytest.skip("Requires PostgreSQL row locks.")
    seal(case, n=100)
    barrier = threading.Barrier(20)

    def worker(i):
        close_old_connections()
        try:
            barrier.wait(timeout=20)
            data = {"purpose": "verify", "count": 1, "round": i + 1, "expires_at": case.budget.deadline_at}
            return reserve(case.window, data, str(i))["status"]
        except Conflict:
            return "conflict"
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=20) as pool:
        outcomes = list(pool.map(worker, range(20)))
    assert outcomes.count("pending") == 5
    assert outcomes.count("conflict") == 15
    case.budget.refresh_from_db()
    assert case.budget.verify_held == sum(case.budget.ledger_entries.values_list("units", flat=True)) == 5


def test_shared_statistics_use_serving_threshold_and_labeled_calibration_only():
    probabilities = [.1, .6, .9]
    assert cbpe_error(probabilities, .8) == pytest.approx(.8 / 3)
    threshold = fit_atc(list(zip(probabilities, [0, 1, 1], strict=True)), .8)
    assert atc_error(probabilities, threshold) == pytest.approx(1 / 3)
    low, high = newcombe(0, 10, 0, 10)
    assert low < 0 < high
    key = "fixture"
    canonical = hashlib.sha256(b'[1701,"rank","fixture"]').digest()
    assert pool_and_rank(1701, key, {"verify": 60, "train": 20, "gate": 20})[1] == int.from_bytes(
        canonical[:8], "big",
    )

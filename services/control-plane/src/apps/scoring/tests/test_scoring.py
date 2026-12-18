from datetime import timedelta
from unittest.mock import Mock
from uuid import uuid4, uuid5

import pytest
from django.contrib.auth.models import Permission
from django.utils import timezone

from apps.catalog.models import ModelProject
from apps.production.models import PredictionRecord
from apps.scoring import client, service, tasks
from apps.scoring.models import ScoringSession
from common.api.exceptions import Conflict

pytestmark = pytest.mark.django_db
CALIBRATION = {
    "positive_class_probability": 0.9,
    "decision_threshold": 0.5,
    "calibration_version": "v1-" + "a" * 64,
    "class_mapping": {"0": "neg", "1": "pos"},
}


class Source:
    def __init__(self, total):
        self.total = total
        self.reads = []

    def read(self, offset, limit):
        self.reads.append((offset, limit))
        return [service.Sample(f"s{i}", {"x": i}) for i in range(offset, min(offset + limit, self.total))]


class Gateway:
    """Stands in for the model-server: records batches and can run a hook while 'scoring'."""

    def __init__(self):
        self.calls = []
        self.hook = None
        self.error = None

    def __call__(self, session, items):
        self.calls.append([key for key, _ in items])
        if self.hook:
            self.hook()
        if self.error:
            raise self.error
        return {
            key: {"ok": True, "prediction": "pos", "confidence": 90.0, **CALIBRATION} for key, _ in items
        }


@pytest.fixture
def case(django_user_model, settings, monkeypatch):
    settings.SCORING_ENABLED = True
    owner = django_user_model.objects.create_user("score@example.com", "password")
    owner.user_permissions.add(Permission.objects.get(codename="run_scoring"))
    project = ModelProject.objects.create(owner=owner, name="Scoring")
    version = project.versions.create(version="1")
    source, gateway = Source(5), Gateway()
    revision = uuid4()
    state = {"revision": revision}
    monkeypatch.setattr(service, "score_batch", gateway)
    monkeypatch.setitem(
        service.SCOPES, "replay",
        service.Scope(lambda session: source, lambda session: None if session.revision_id == state["revision"] else "revision_changed"),
    )
    session = service.create_session(project, version, "replay", uuid4(), revision, total=5, batch_size=2)
    return Mock(project=project, version=version, source=source, gateway=gateway, session=session, state=state, owner=owner)


def stored(case):
    return list(case.session.samples.order_by("ordinal").values_list("sample_key", flat=True))


def test_create_session_is_idempotent_and_rejects_a_changed_retry(case):
    s = case.session
    again = service.create_session(case.project, case.version, "replay", s.subject_id, s.revision_id, total=5, batch_size=2)
    assert again.pk == s.pk
    with pytest.raises(Conflict):
        service.create_session(case.project, case.version, "replay", s.subject_id, uuid4(), total=5, batch_size=2)


def test_create_session_requires_the_scoped_enablement(case, django_user_model, settings):
    other = django_user_model.objects.create_user("plain@example.com", "password")
    project = ModelProject.objects.create(owner=other, name="Plain")
    with pytest.raises(service.Stop) as raised:
        service.create_session(project, project.versions.create(version="1"), "replay", uuid4(), uuid4(), total=1)
    assert raised.value.reason == "not_enabled"
    settings.SCORING_ENABLED = False
    with pytest.raises(service.Stop):
        service.create_session(case.project, case.version, "replay", uuid4(), uuid4(), total=1)


def test_run_scores_every_sample_once_in_batches_and_completes(case):
    assert service.run(case.session.public_id) == "done"
    case.session.refresh_from_db()
    assert (case.session.state, case.session.cursor, case.session.stop_reason) == ("completed", 5, "completed")
    assert stored(case) == [f"s{i}" for i in range(5)]
    assert case.gateway.calls == [["s0", "s1"], ["s2", "s3"], ["s4"]]
    assert case.session.batch_dispatches == 3
    row = case.session.samples.get(sample_key="s3")
    assert row.prediction_id == uuid5(case.session.public_id, "s3")
    assert (row.ok, row.prediction, row.calibration_version) == (True, "pos", CALIBRATION["calibration_version"])
    assert PredictionRecord.objects.count() == 0


def test_rejected_samples_are_kept_as_one_logical_record(case, monkeypatch):
    original = case.gateway

    def reject_s1(session, items):
        result = original(session, items)
        if "s1" in result:
            result["s1"] = {"ok": False, "code": "invalid_input"}
        return result

    monkeypatch.setattr(service, "score_batch", reject_s1)
    service.run(case.session.public_id)
    bad = case.session.samples.get(sample_key="s1")
    assert (bad.ok, bad.error_code, bad.prediction) == (False, "invalid_input", None)
    assert case.session.samples.count() == 5


def test_a_finished_session_is_not_scored_again(case):
    service.run(case.session.public_id)
    calls = len(case.gateway.calls)
    assert service.run(case.session.public_id) == "done"
    assert len(case.gateway.calls) == calls and case.session.samples.count() == 5


def test_duplicate_delivery_after_lease_expiry_commits_once(case):
    first = service.claim(case.session.public_id)
    ScoringSession.objects.filter(pk=first.session.pk).update(lease_expires_at=timezone.now() - timedelta(seconds=1))
    second = service.claim(case.session.public_id)
    assert second.offset == first.offset == 0
    results = case.gateway(case.session, [(s.key, s.features) for s in second.samples])
    assert service.commit(second, results) is True
    assert service.commit(first, results) is False
    assert stored(case) == ["s0", "s1"] and ScoringSession.objects.get(pk=case.session.pk).cursor == 2


def test_a_live_lease_blocks_a_second_claimant(case):
    assert service.claim(case.session.public_id)
    assert service.claim(case.session.public_id) is None


def test_stop_during_scoring_discards_the_in_flight_batch(case):
    case.gateway.hook = lambda: service.request_stop(case.session.public_id)
    assert service.run(case.session.public_id) == "done"
    case.session.refresh_from_db()
    assert (case.session.state, case.session.stop_reason, case.session.cursor) == ("stopped", "stopped", 0)
    assert stored(case) == []


def test_stop_before_any_claim_stops_immediately(case):
    service.request_stop(case.session.public_id)
    case.session.refresh_from_db()
    assert case.session.state == "stopped"
    assert service.run(case.session.public_id) == "done" and case.gateway.calls == []


def test_worker_loss_resumes_from_the_checkpoint(case):
    claim = service.claim(case.session.public_id)
    assert service.commit(claim, case.gateway(case.session, [(s.key, s.features) for s in claim.samples]))
    lost = service.claim(case.session.public_id)
    assert lost.offset == 2  # this worker dies here: no commit, no release
    ScoringSession.objects.filter(pk=case.session.pk).update(lease_expires_at=timezone.now() - timedelta(seconds=1))
    case.gateway.calls.clear()
    assert service.run(case.session.public_id) == "done"
    assert case.gateway.calls == [["s2", "s3"], ["s4"]]
    assert stored(case) == [f"s{i}" for i in range(5)]
    assert ScoringSession.objects.get(pk=case.session.pk).state == "completed"


@pytest.mark.parametrize("reason", ["version_unavailable", "version_mismatch"])
def test_pinned_version_problems_stop_with_a_clear_reason(case, reason):
    case.gateway.error = service.Stop(reason)
    assert service.run(case.session.public_id) == "done"
    case.session.refresh_from_db()
    assert (case.session.state, case.session.stop_reason) == ("failed", reason)
    assert stored(case) == []


def test_transient_outage_releases_the_lease_then_gives_up(case, settings):
    settings.SCORING_MAX_ATTEMPTS = 2
    case.gateway.error = client.Retryable()
    assert service.run(case.session.public_id) == "retry"
    case.session.refresh_from_db()
    assert (case.session.state, case.session.lease_token, case.session.attempts) == ("running", None, 1)
    assert service.run(case.session.public_id) == "done"
    case.session.refresh_from_db()
    assert (case.session.state, case.session.stop_reason) == ("failed", "scoring_unavailable")


def test_progress_resets_the_attempt_counter(case):
    case.gateway.error = client.Retryable()
    service.run(case.session.public_id)
    case.gateway.error = None
    service.run(case.session.public_id)
    assert ScoringSession.objects.get(pk=case.session.pk).attempts == 0


def test_revision_change_between_claim_and_commit_discards_the_batch(case):
    case.gateway.hook = lambda: case.state.update(revision=uuid4())
    service.run(case.session.public_id)
    case.session.refresh_from_db()
    assert (case.session.state, case.session.stop_reason) == ("failed", "revision_changed")
    assert stored(case) == []


def test_version_deleted_during_scoring_discards_the_batch(case):
    case.gateway.hook = lambda: case.version.__class__.objects.filter(pk=case.version.pk).update(deletion_requested=True)
    service.run(case.session.public_id)
    case.session.refresh_from_db()
    assert (case.session.state, case.session.stop_reason) == ("failed", "version_unavailable")
    assert stored(case) == []


def test_project_deletion_during_scoring_discards_the_batch(case):
    case.gateway.hook = lambda: ModelProject.objects.filter(pk=case.project.pk).update(
        is_active=False, deletion_state="deleting"
    )
    service.run(case.session.public_id)
    assert ScoringSession.objects.get(pk=case.session.pk).stop_reason == "project_unavailable"
    assert stored(case) == []


def test_owner_losing_the_enablement_stops_the_run(case):
    case.owner.user_permissions.clear()
    service.run(case.session.public_id)
    assert ScoringSession.objects.get(pk=case.session.pk).stop_reason == "not_enabled"
    assert case.gateway.calls == []


def test_a_source_that_returns_too_few_rows_fails_the_run(case):
    case.source.total = 3
    service.run(case.session.public_id)
    case.session.refresh_from_db()
    assert (case.session.state, case.session.stop_reason, case.session.cursor) == ("failed", "source_changed", 2)


def test_project_lock_is_taken_only_after_scoring(case, monkeypatch):
    events = []
    monkeypatch.setattr(service, "project_lock", lambda pk: events.append("lock"))
    original = case.gateway
    monkeypatch.setattr(service, "score_batch", lambda s, i: events.append("score") or original(s, i))
    service.run(case.session.public_id)
    assert events == ["score", "lock"] * 3


def test_scan_requeues_only_sessions_without_a_live_lease(case, monkeypatch):
    sent = []
    monkeypatch.setattr(tasks.score_session, "delay", lambda session_id: sent.append(session_id))
    leased = service.claim(case.session.public_id)
    tasks.scan_scoring()
    assert sent == []
    ScoringSession.objects.filter(pk=leased.session.pk).update(lease_expires_at=timezone.now() - timedelta(seconds=1))
    tasks.scan_scoring()
    assert sent == [str(case.session.public_id)]


def test_project_cleanup_waits_for_a_live_scoring_lease(case):
    from apps.catalog.projects.deletion import _ct_writes_in_progress

    assert not _ct_writes_in_progress(case.project)
    service.claim(case.session.public_id)
    assert _ct_writes_in_progress(case.project)


# --- HTTP client ---------------------------------------------------------------------------------


@pytest.fixture
def http(case, settings, monkeypatch):
    settings.SCORING_SERVICE_TOKEN = "token-for-tests"
    settings.MODEL_SERVER_INTERNAL_URL = "http://gateway:5000"
    sent = Mock()
    monkeypatch.setattr(client, "_post", sent)
    return sent


def reply(status=200, payload=None):
    return Mock(status_code=status, json=lambda: payload)


def good(keys, version):
    return {
        "model_version_id": str(version.public_id), "scope": "replay",
        "results": [{"sample_id": k, "ok": True, "prediction": "pos", "confidence": 1.0, **CALIBRATION} for k in keys],
    }


def test_client_posts_the_pinned_batch_with_the_service_token(case, http):
    http.return_value = reply(200, good(["a", "b"], case.version))
    out = client.score_batch(case.session, [("a", {"x": 1}), ("b", {"x": 2})])
    assert set(out) == {"a", "b"} and out["a"]["prediction"] == "pos"
    url, body, headers, timeout = http.call_args.args
    assert url == f"http://gateway:5000/internal/scoring/model-versions/{case.version.public_id}/predict-batch"
    assert headers == {"X-Service-Token": "token-for-tests"}
    assert body["scope"] == "replay" and body["project_id"] == str(case.project.public_id)
    assert body["max_concurrency"] == case.session.max_concurrency
    assert body["items"] == [{"sample_id": "a", "features": {"x": 1}}, {"sample_id": "b", "features": {"x": 2}}]
    assert timeout[0] < timeout[1]


@pytest.mark.parametrize(
    ("status", "code", "stop"),
    [(409, "version_unavailable", "version_unavailable"), (404, "version_not_found", "version_unavailable"),
     (409, "version_mismatch", "version_mismatch"), (401, "service_token_invalid", "scoring_unavailable"),
     (503, "scoring_disabled", "scoring_unavailable")],
)
def test_client_maps_gateway_refusals_to_stop_reasons(case, http, status, code, stop):
    http.return_value = reply(status, {"detail": {"code": code}})
    with pytest.raises(service.Stop) as raised:
        client.score_batch(case.session, [("a", {})])
    assert raised.value.reason == stop


@pytest.mark.parametrize("failure", [reply(503, {"detail": {"code": "worker_unavailable"}}), reply(502, None), OSError()])
def test_client_treats_outages_as_retryable(case, http, failure):
    if isinstance(failure, Exception):
        http.side_effect = failure
    else:
        http.return_value = failure
    with pytest.raises(client.Retryable):
        client.score_batch(case.session, [("a", {})])


def test_client_rejects_an_answer_for_another_version_or_missing_samples(case, http):
    wrong = good(["a"], case.version) | {"model_version_id": str(uuid4())}
    http.return_value = reply(200, wrong)
    with pytest.raises(service.Stop) as raised:
        client.score_batch(case.session, [("a", {})])
    assert raised.value.reason == "version_mismatch"
    http.return_value = reply(200, good(["a"], case.version))
    with pytest.raises(client.Retryable):
        client.score_batch(case.session, [("a", {}), ("b", {})])


def test_client_without_a_token_stops_instead_of_calling(case, http, settings):
    settings.SCORING_SERVICE_TOKEN = ""
    with pytest.raises(service.Stop):
        client.score_batch(case.session, [("a", {})])
    http.assert_not_called()

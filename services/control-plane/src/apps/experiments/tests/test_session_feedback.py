import hmac
import threading
from contextlib import ExitStack, contextmanager
from dataclasses import replace
from datetime import timedelta
from hashlib import sha256
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock
from uuid import uuid4, uuid5

import pytest
import requests
from django.contrib.auth.models import Permission
from django.utils import timezone

from apps.catalog.models import Dataset
from apps.ct.labeling import reserve
from apps.ct.tests import test_core
from apps.experiments import session_feedback
from apps.scoring.models import ScoringSession
from ct_statistics import canonical_json
from infrastructure.storage.paths import dataset_prefix

pytestmark = pytest.mark.django_db

LABELS = b"sample_id,label,label_time\nfirst,1,10\nsecond,0,20\nextra,1,10\n"
case = test_core.case


@pytest.fixture(params=["private", "public"])
def delivery_case(case, settings, monkeypatch, request):
    case.project.access_mode = request.param
    case.project.save(update_fields=["access_mode"])
    from apps.experiments.models import ReplayPlan

    ReplayPlan.objects.get_or_create(name="self-service")
    settings.SCORING_ENABLED = True
    settings.CT_SELF_SERVICE_ENABLED = True
    settings.RQ1_REPLAY_EVALUATOR_URL = "http://evaluator.invalid/deliver"
    settings.RQ1_REPLAY_EVALUATOR_KEY = uuid4().hex
    owner = case.project.owner
    owner.user_permissions.add(
        Permission.objects.get(content_type__app_label="ctconfig", codename="use_self_service"),
        Permission.objects.get(content_type__app_label="scoring", codename="run_scoring"),
        Permission.objects.get(content_type__app_label="catalog", codename="add_dataset"),
    )
    session_id, revision_id, snapshot_id = uuid4(), uuid4(), uuid4()
    ScoringSession.objects.create(
        scope="replay", subject_id=session_id, project=case.project, version=case.champion,
        revision_id=revision_id, total=2,
    )
    case.window.status = "sealed"
    case.window.replay_keys = {}
    for rank, key in enumerate(("first", "second", "extra")):
        sample_id = uuid5(session_id, key)
        row = test_core.prediction(case, public_id=sample_id)
        case.window.replay_keys[str(sample_id)] = key
        case.window.samples.create(prediction=row, pool="verify", randomized_rank=rank, sample_key=key)
    case.window.save()
    reserve(case.window, {"purpose": "verify", "round": 1, "count": 2, "expires_at": case.budget.deadline_at}, "test")
    request = case.window.label_requests.get()
    session = SimpleNamespace(
        public_id=session_id, project=case.project, policy_id=case.window.policy_id, budget_id=case.budget.pk,
        windows=case.budget.windows, state="running",
    )
    prefix = dataset_prefix(owner.tenant_id, case.project.public_id, snapshot_id)
    checksum = sha256(LABELS).hexdigest()
    pin = session_feedback.LabelPin(
        case.project.public_id, session_id, revision_id, snapshot_id,
        f"{prefix}private/labels-{checksum}.csv", checksum,
    )
    Dataset.objects.create(
        public_id=snapshot_id, project=case.project, version_id=case.champion.public_id, state="ready",
        verified=True, file_name="input.csv", size_bytes=100, labels_key=pin.labels_key, labels_sha256=checksum,
    )
    storage = Mock(bucket="test", **{"presigned_get.return_value": "http://storage.invalid/labels"})
    monkeypatch.setattr(session_feedback, "S3Storage", lambda: storage)
    return SimpleNamespace(session=session, pin=pin, request=request, storage=storage, budget=case.budget)


@pytest.mark.parametrize("field", ("project_id", "session_id", "revision_id", "snapshot_id"))
def test_delivery_signer_denies_wrong_pin(delivery_case, field):
    case = delivery_case
    with pytest.raises(ValueError):
        session_feedback.build_request(case.session, replace(case.pin, **{field: uuid4()}), case.request.public_id)
    case.storage.presigned_get.assert_not_called()


def test_delivery_signer_requires_the_private_content_addressed_key(delivery_case):
    case = delivery_case
    wrong = case.pin.labels_key.replace(f"private/labels-{case.pin.labels_sha256}.csv", "input.csv")
    with pytest.raises(ValueError):
        session_feedback.build_request(case.session, replace(case.pin, labels_key=wrong), case.request.public_id)
    case.storage.presigned_get.assert_not_called()


def test_delivery_signer_rejects_a_pin_that_disagrees_with_the_ready_snapshot(delivery_case):
    case = delivery_case
    checksum = "a" * 64
    wrong_key = case.pin.labels_key.replace(case.pin.labels_sha256, checksum)
    stale = replace(case.pin, labels_key=wrong_key, labels_sha256=checksum)
    with pytest.raises(ValueError, match="snapshot"):
        session_feedback.build_request(case.session, stale, case.request.public_id)
    case.storage.presigned_get.assert_not_called()


def test_delivery_signer_denies_nonreserved_and_expired_samples(delivery_case):
    case = delivery_case
    with pytest.raises(ValueError):
        session_feedback.build_request(
            case.session, case.pin, case.request.public_id, eligible_sample_ids={uuid5(case.pin.session_id, "extra")},
        )
    case.request.expires_at = timezone.now() - timedelta(seconds=1)
    case.request.save(update_fields=["expires_at"])
    with pytest.raises(ValueError):
        session_feedback.build_request(case.session, case.pin, case.request.public_id)
    case.storage.presigned_get.assert_not_called()


def test_delivery_signer_presigns_snapshot_and_only_includes_reserved_pairs(delivery_case):
    case = delivery_case
    _, payload = session_feedback.build_request(case.session, case.pin, case.request.public_id, label_cutoff=10)
    assert payload["deadline"] == case.request.expires_at.isoformat()
    assert payload["label_cutoff"] == 10
    assert {item["source_sample_id"] for item in payload["items"]} == {"first", "second"}
    assert {item["session_sample_id"] for item in payload["items"]} == {
        str(uuid5(case.pin.session_id, key)) for key in ("first", "second")
    }
    case.storage.presigned_get.assert_called_once_with(f"s3://test/{case.pin.labels_key}", expires_in=60)


@pytest.mark.parametrize(("seconds_left", "ttl"), [(0.5, 0), (1, 1), (59.5, 59), (60, 60), (61, 60)])
def test_storage_grant_cannot_outlive_request_deadline(delivery_case, monkeypatch, seconds_left, ttl):
    case = delivery_case
    now = timezone.now()
    monkeypatch.setattr(timezone, "now", lambda: now)
    case.request.expires_at = now + timedelta(seconds=seconds_left)
    case.request.save(update_fields=["expires_at"])

    _, payload = session_feedback.build_request(case.session, case.pin, case.request.public_id)

    if ttl == 0:
        assert payload is None
        case.storage.presigned_get.assert_not_called()
    else:
        assert payload["grant_expires_at"] == (now + timedelta(seconds=ttl)).isoformat()
        case.storage.presigned_get.assert_called_once_with(f"s3://test/{case.pin.labels_key}", expires_in=ttl)


def test_slow_signing_discards_a_grant_that_would_outlive_the_deadline(delivery_case, monkeypatch):
    case = delivery_case
    now = timezone.now().replace(microsecond=0)
    case.request.expires_at = now + timedelta(seconds=2)
    case.request.save(update_fields=["expires_at"])
    monkeypatch.setattr(timezone, "now", Mock(side_effect=[now, now, now + timedelta(seconds=1)]))

    _, payload = session_feedback.build_request(case.session, case.pin, case.request.public_id)

    assert payload is None
    case.storage.presigned_get.assert_called_once()


@pytest.fixture
def evaluator(monkeypatch, settings):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[6]))
    from replay.ct_evaluator import Handler, Server, SessionDelivery

    @contextmanager
    def start(control_plane_url="http://control-plane.invalid"):
        with Server(("127.0.0.1", 0), Handler) as server:
            server.key = settings.RQ1_REPLAY_EVALUATOR_KEY.encode()
            server.bundles = {}
            server.session_delivery = SessionDelivery(control_plane_url)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                yield server
            finally:
                server.shutdown()
                thread.join()

    return start


def url(server):
    return f"http://127.0.0.1:{server.server_port}/deliver"


def signed_post(server, payload, *, sign=None, authorization="Bearer test"):
    body = canonical_json(payload)
    signature = hmac.digest(server.key, body if sign is None else canonical_json(sign), "sha256").hex()
    return requests.post(
        url(server), data=body, timeout=5,
        headers={"X-Replay-Signature": signature, "Authorization": authorization},
    )


def test_evaluator_rejects_tampered_scope_and_expired_grants(delivery_case, evaluator, monkeypatch):
    case = delivery_case
    _, payload = session_feedback.build_request(case.session, case.pin, case.request.public_id)
    get = Mock()
    monkeypatch.setattr(requests.Session, "get", get)
    expired = (timezone.now() - timedelta(seconds=1)).isoformat()
    with evaluator() as server:
        assert requests.get(url(server).replace("/deliver", "/readyz"), timeout=5).status_code == 200
        for field in ("project_id", "session_id", "revision_id", "snapshot_id", "request"):
            assert signed_post(server, {**payload, field: str(uuid4())}, sign=payload).status_code == 403
        item = {**payload["items"][0], "source_sample_id": "extra"}
        assert signed_post(server, {**payload, "items": [item]}, sign=payload).status_code == 403
        assert signed_post(server, {**payload, "items": [item]}).status_code == 400
        assert signed_post(server, {**payload, "deadline": expired}).status_code == 204
        assert signed_post(server, {**payload, "grant_expires_at": expired}).status_code == 403
    get.assert_not_called()


@pytest.mark.parametrize("valid_digest", (False, True))
def test_evaluator_rejects_bad_object_before_any_feedback(delivery_case, evaluator, monkeypatch, valid_digest):
    case = delivery_case
    _, payload = session_feedback.build_request(case.session, case.pin, case.request.public_id)
    # The sealed object is missing one reserved sample even when its digest matches.
    incomplete = b"sample_id,label,label_time\nfirst,1,10\n"
    if valid_digest:
        payload["labels_sha256"] = sha256(incomplete).hexdigest()
    storage_response = MagicMock(status_code=200)
    storage_response.__enter__.return_value = storage_response
    storage_response.iter_content.return_value = iter((incomplete,))
    monkeypatch.setattr(requests.Session, "get", Mock(return_value=storage_response))
    with evaluator() as server:
        assert signed_post(server, payload).status_code == 400


def test_evaluator_accepts_a_session_grant_larger_than_the_bundle_limit(delivery_case, evaluator):
    case = delivery_case
    _, payload = session_feedback.build_request(case.session, case.pin, case.request.public_id)
    payload["items"] = []
    for index in range(5_000):
        source = f"{index:0128d}"
        payload["items"].append({
            "item_id": str(uuid4()), "session_sample_id": str(uuid5(case.pin.session_id, source)),
            "source_sample_id": source,
        })
    assert len(canonical_json(payload)) > 2**20
    with evaluator() as server:
        assert signed_post(server, payload, authorization="").status_code == 428


@pytest.mark.django_db(transaction=True)
def test_restart_across_two_replicas_reissues_and_commits_each_item_once(
    delivery_case, evaluator, live_server, monkeypatch, settings,
):
    case = delivery_case
    s3 = Mock(status_code=200)
    s3.iter_content.side_effect = lambda **_: iter((LABELS[:19], LABELS[19:]))
    storage_response = MagicMock()
    storage_response.__enter__.return_value = s3
    monkeypatch.setattr(requests.Session, "get", Mock(return_value=storage_response))
    original = requests.Session.post
    transport = []
    feedback = []
    routes = []

    def post(client, address, **kwargs):
        if address == settings.RQ1_REPLAY_EVALUATOR_URL:
            target = routes.pop(0)
            response = original(client, url(target), **kwargs)
            transport.append(response.status_code)
            return response
        kwargs["timeout"] = (2, 10)
        response = original(client, address, **kwargs)
        assert response.status_code == 201
        feedback.append(kwargs["json"])
        if len(feedback) == 1:
            with original(client, address, **kwargs) as duplicate:
                assert duplicate.status_code == 201
                assert duplicate.json() == response.json()
            response.close()
            raise requests.ConnectionError("simulated lost response after commit")
        return response

    monkeypatch.setattr(requests.Session, "post", post)
    with ExitStack() as stack:
        control_plane_url = live_server.url.replace("localhost", "127.0.0.1")
        first = stack.enter_context(evaluator(control_plane_url))
        second = stack.enter_context(evaluator(control_plane_url))
        routes.extend([first, first])
        with pytest.raises(OSError):
            session_feedback.deliver(case.session, case.pin, case.request.public_id, label_cutoff=10)
        case.budget.refresh_from_db()
        assert (case.budget.verify_held, case.budget.verify_used) == (1, 1)
        first.session_delivery = type(first.session_delivery)(control_plane_url)
        routes.extend([second, first])
        session_feedback.deliver(case.session, case.pin, case.request.public_id, label_cutoff=20)

    case.budget.refresh_from_db()
    assert transport == [428, 503, 428, 204]
    assert [body["label"] for body in feedback] == ["1", "0"]
    assert (case.budget.verify_held, case.budget.verify_used) == (0, 2)
    assert case.budget.ledger_entries.filter(entry_type="commit").count() == 2

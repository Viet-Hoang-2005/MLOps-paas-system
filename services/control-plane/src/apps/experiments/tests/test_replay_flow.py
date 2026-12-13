"""Exercise the HTTP, worker and sealed input contracts together."""

from datetime import timedelta

import pytest
from django.contrib.auth.models import Permission
from django.utils import timezone

from apps.ct.evidence import seal_window
from apps.ct.labeling import enqueue
from apps.ct.policy import evaluate
from apps.ct.tasks import claim
from apps.ct.tests.test_core import ObjectStore, jwt_client
from apps.experiments.models import ReplaySession
from apps.experiments.tasks import reconcile_replay
from apps.production.models import PredictionRecord

from . import test_replay_input
from .test_replay_sessions import URL, post

demo = test_replay_input.demo


@pytest.mark.django_db
def test_replay_sealed_bundle_through_owner_api(demo, monkeypatch):
    project = demo.session.project
    owner = project.owner
    owner.user_permissions.add(Permission.objects.get(codename="control_replay"))
    client = jwt_client(owner)
    bundle, = client.get(URL).json()["bundles"]
    assert not bundle["issues"] and bundle["total_windows"] == 2
    body = {
        "project_id": bundle["project_id"], "episode_key": bundle["episode_key"],
        "checksum": bundle["checksum"], "bundle_id": bundle["id"],
        "expected_version": bundle["policy_version"], "mode": "step",
    }
    created = post(client, body, key="create")
    assert created.status_code == 201
    session = created.json()
    detail = session["id"] + "/"
    store = ObjectStore()
    for ordinal, state in enumerate(("paused", "completed"), start=1):
        data = {"expected_version": session["version"]}
        key = f"advance-{ordinal}"
        advance = post(client, data, detail + "advance/", key)
        assert advance.status_code == 200
        reconcile_replay(session["id"])
        assert post(client, data, detail + "advance/", key).json() == advance.json()
        assert post(client, data, detail + "advance/").status_code == 409
        reconcile_replay(session["id"])
        window = ReplaySession.objects.get().current_window
        assert window.ordinal == ordinal
        assert window.verification["replay_remaining"] == (2 - ordinal) * 512
        assert project.evidence_windows.count() == ordinal
        assert PredictionRecord.objects.count() == ordinal * 512
        event = project.ct_outbox_events.get(kind="seal-window", aggregate_id=window.public_id)
        seal_window(claim(event.pk), window, store, timezone.now())
        # Skip external Drift. CBPE alone triggers B4 verification for this cohort.
        event = enqueue(project.pk, "evaluate-window", window.public_id)
        assert not evaluate(claim(event.pk), window)
        assert window.decisions.get().action == "request_labels"
        reconcile_replay(session["id"])
        waiting = client.get(URL + detail).json()
        assert waiting["cursor"] == ordinal - 1 and waiting["deadline_at"]
        # No Evaluator is listening. Cross both verification deadlines without sleeping.
        now = window.sealed_at + timedelta(seconds=window.policy.config["window_seconds"] + 1)
        with monkeypatch.context() as clock:
            clock.setattr(timezone, "now", lambda now=now: now)
            reconcile_replay(session["id"])
            assert evaluate(claim(event.pk), window)
        assert window.label_requests.get().status == "expired"
        assert window.decisions.get(action="hold").reason_code == "second_round_unavailable"
        reconcile_replay(session["id"])
        session = client.get(URL + detail).json()
        assert session["window_id"] == str(window.public_id)
        assert (session["state"], session["cursor"]) == (state, ordinal)
    demo.budget.refresh_from_db()
    assert demo.budget.verify_held == demo.budget.verify_used == 0
    assert demo.budget.ledger_entries.filter(entry_type="release").count() == 2
    assert client.get(URL).json()["bundles"][0]["issues"]
    assert post(client, body).status_code == 409
    assert post(client, body, key="create").json() == created.json()

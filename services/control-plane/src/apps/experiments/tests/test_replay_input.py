import json
import shutil
import threading
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
import requests
from django.utils import timezone

from apps.catalog.models import ModelProject
from apps.ct.bootstrap import sha256
from apps.ct.evidence import seal_window
from apps.ct.labeling import digest, reserve
from apps.ct.models import Feedback
from apps.ct.tasks import claim
from apps.ct.tests.test_core import ObjectStore
from apps.deployment.models import Build, Deployment
from apps.experiments.replay_input import deliver_feedback, list_bundles, register_next
from apps.production.models import PredictionRecord
from ct_statistics import canonical_json

ROOT = Path(__file__).resolve().parents[6]
pytestmark = pytest.mark.django_db


@pytest.fixture
def demo(settings, tmp_path, monkeypatch, django_user_model):
    monkeypatch.syspath_prepend(str(ROOT))
    import numpy as np
    import pandas as pd

    from replay.ct_evaluator import Delivery
    from replay.rq1.contracts import design_and_lock
    from replay.rq1.prepare import seal_episode

    settings.CT_ENABLED = True
    settings.RQ1_REPLAY_EVALUATOR_KEY = uuid4().hex
    settings.RQ1_REPLAY_EVALUATOR_URL = "http://127.0.0.1:1/deliver"
    public, private = tmp_path / "public", tmp_path / "restricted"
    public.mkdir()
    design, lock = design_and_lock()
    model = "diabetes-logreg"
    pilot = lock["models"][model]
    champion = pilot["champion"]
    (public / model).mkdir()
    schema_path = public / model / "feature_schema.json"
    shutil.copy(ROOT / "models" / model / "training/feature_schema.json", schema_path)
    schema = json.loads(schema_path.read_bytes())
    # Synthetic sealed rows and a matching isolated test deployment. No production fixture exception.
    mapping = {"0": "negative", "1": "positive"}
    count = 1024
    frame = pd.DataFrame({name: ["1"] * count for name in schema["feature_order"]})
    frame["sample_id"] = [f"test-{i}" for i in range(count)]
    # Pin this test cohort and checkout's schema bytes in a test-only Pilot lock.
    champion["feature_schema_sha256"] = sha256(schema_path.read_bytes())
    pilot["split"]["pilot"] = {"rows": count, "membership_sha256": digest(sorted(frame["sample_id"]))}
    design["pilot_lock_sha256"] = digest(lock)
    (public / "pilot-config.lock.json").write_bytes(canonical_json({**lock, "lock_sha256": digest(lock)}))
    (public / "rq1-design-v1.json").write_bytes(canonical_json(design))
    monkeypatch.setattr("apps.experiments.replay_bundle.DESIGN", digest(design))
    frame["label"] = np.arange(count) % 2
    frame["probability"] = 0.2
    frame["prediction"] = mapping["1"]
    reference = {"rows": count, "errors": count // 2}
    context = {
        **lock, "design": design, "model": model, "scope": "pilot", "policy": pilot,
        "schema": schema, "mapping": mapping, "threshold": champion["decision_threshold"],
        "statistics": reference, "source_sha256": {"pilot": pilot["pilot_manifest_sha256"]}, "drift": {},
    }
    sealed = seal_episode(
        public, private, frame, frame, context, "S4", "age", 1701, {}, np.zeros(count), {},
    )
    bundle = public / sealed["episode"]
    delivery = Delivery(bundle, private / sealed["episode"])
    quotas = delivery.quotas
    owner = django_user_model.objects.create_user("demo@example.com", "test")
    project = ModelProject.objects.create(owner=owner, name="Replay Demo")
    version = project.versions.create(version="1")
    for kind in ("source", "calibration", "label_mapping", "input_schema"):
        checksum = champion["model_sha256" if kind == "source" else f"{kind}_sha256"]
        version.artifacts.create(kind=kind, name=kind, checksum=checksum)
    build = Build.objects.create(project=project, version=version, status="ready")
    project.active_deployment = Deployment.objects.create(build=build, version=version, status="succeeded")
    project.save()
    deadline = timezone.now() + timedelta(hours=1)
    budget = project.label_budgets.create(
        episode_key="demo", seed=1701, deadline_at=deadline, total_quota=sum(quotas.values()),
        **{f"{pool}_quota": n for pool, n in quotas.items()},
    )
    config = {
        "mode": "replay", "episode": budget.episode_key, "seed": budget.seed, "model": model,
        "pilot_lock_sha256": design["pilot_lock_sha256"], "pilot_model": pilot, "pool_percent": lock["pool_percent"],
        "threshold": context["threshold"], "class_mapping": mapping, "features": schema["feature_order"],
        "calibration_version": champion["calibration_version"], "champion_pk": version.pk, "reference_errors": reference,
        "quota": quotas, "deadline": deadline.isoformat(), "gate_limits": lock["gate"],
        "window_seconds": 900, "grace_seconds": 0, "atc_threshold": .6,
        "automation_recipe": {
            "source_snapshot_id": pilot["snapshot_id"],
            "files": {"feature_schema.json": {"sha256": champion["feature_schema_sha256"]}},
        },
    }
    checksum = digest(config)
    for role in ("reference", "calibration"):
        snapshot = project.dataset_snapshots.create(
            role=role, sealed_at=timezone.now(), schema_checksum=champion["feature_schema_sha256"],
            metadata={"source_snapshot_id": pilot["snapshot_id"], "champion_id": str(version.public_id)},
        )
        config[f"{role}_pk"], config[f"{role}_id"] = snapshot.pk, str(snapshot.public_id)
    policy = project.maintenance_policies.create(
        policy_kind="b4", version=1, is_active=True, config=config, checksum=checksum,
    )
    catalog = public / "catalog.json"
    entry = {"episode": sealed["episode"], "checksum": sealed["manifest_sha256"]}
    catalog.write_bytes(canonical_json({str(project.public_id): {"demo": entry}}))
    settings.RQ1_REPLAY_CATALOG = str(catalog)
    result, = list_bundles(project)
    assert not result["issues"] and result["source_kind"] == "pilot"
    assert str(tmp_path) not in json.dumps(result)
    session = SimpleNamespace(
        project=project, policy=policy, episode_key="demo", bundle_id=result["id"], checksum=entry["checksum"],
        cursor=0, total_windows=2, current_window=None, windows=budget.windows,
        public_id=uuid4(), state="running", mode="step",
    )
    return SimpleNamespace(session=session, bundle=bundle, delivery=delivery, budget=budget, catalog=catalog)


def test_pinned_inputs_and_project_isolation(demo, settings):
    session = demo.session
    other = ModelProject.objects.create(owner=session.project.owner, name="Other")
    assert list_bundles(other) == []
    for change in ({"project": other}, {"checksum": "0" * 64}, {"episode_key": "different"}, {"cursor": 1}):
        with pytest.raises(ValueError):
            register_next(SimpleNamespace(**{**vars(session), **change}))
    demo.budget.seed += 1
    demo.budget.save()
    with pytest.raises(ValueError):
        register_next(session)
    demo.budget.seed -= 1
    demo.budget.save()
    session.project.active_deployment.version.artifacts.filter(kind="source").update(checksum="0" * 64)
    assert list_bundles(session.project)[0]["issues"]
    with pytest.raises(ValueError):
        register_next(session)
    settings.RQ1_REPLAY_CATALOG = ""
    assert list_bundles(session.project) == []
    assert not PredictionRecord.objects.exists()


@pytest.mark.parametrize("tamper", ["file", "extra", "seed", "interval", "schema", "fixture", "membership"])
def test_even_reapproved_invalid_contracts_are_rejected(demo, tamper):
    path = demo.bundle / "manifest.json"
    manifest = json.loads(path.read_bytes())
    manifest.pop("sha256")
    if tamper == "file":
        (demo.bundle / "samples.csv").write_bytes(b"changed")
    elif tamper == "extra":
        (demo.bundle / "labels.csv").touch()
    elif tamper == "seed":
        manifest["seed"] += 1
    elif tamper == "interval":
        manifest["windows"][0]["starts_at"] = "2020-01-01T00:00:00"
    elif tamper == "schema":
        manifest["schema"]["feature_order"].append("Label")
    elif tamper == "fixture":
        manifest["scope"] = "fixture"
    else:
        manifest["windows"][0]["membership_sha256"] = "f" * 64
    manifest["sha256"] = digest(manifest)
    path.write_bytes(canonical_json(manifest))
    catalog = json.loads(demo.catalog.read_bytes())
    catalog[str(demo.session.project.public_id)]["demo"]["checksum"] = manifest["sha256"]
    demo.catalog.write_bytes(canonical_json(catalog))
    assert list_bundles(demo.session.project) == []


def test_retries_require_the_same_predictions_and_active_policy(demo):
    session = demo.session
    first = register_next(session)
    assert register_next(session) == first
    assert session.project.evidence_windows.count() == 1
    assert PredictionRecord.objects.count() == len(first.replay_keys) == 512
    row = PredictionRecord.objects.first()
    assert row.features["time_in_hospital"] == 1.0
    assert row.features["admission_source_id"] == "1"
    row.observed_at = first.ends_at
    row.save()
    with pytest.raises(ValueError):
        register_next(session)
    session.policy.is_active = False
    session.policy.save()
    session.cursor = 1
    with pytest.raises(ValueError):
        register_next(session)
    assert PredictionRecord.objects.count() == 512


def test_deliver_only_reserved_items_in_the_matching_pool_before_expiry(demo):
    session = demo.session
    window = session.current_window = register_next(session)
    event = claim(session.project.ct_outbox_events.get(kind="seal-window").pk)
    seal_window(event, window, ObjectStore(), timezone.now())
    reserve(window, {"purpose": "gate", "round": 1, "count": 1, "expires_at": demo.budget.deadline_at}, "b4:gate:1")
    request = window.label_requests.get()
    request.purpose = "train"
    request.save()
    session.windows = demo.budget.windows.none()
    deliver_feedback(session)
    session.windows = demo.budget.windows
    with pytest.raises(ValueError):
        deliver_feedback(session)
    request.purpose = "gate"
    request.expires_at = timezone.now()
    request.save()
    deliver_feedback(session)
    request.refresh_from_db()
    assert not request.evaluator_token_hash and not Feedback.objects.exists()


@pytest.mark.django_db(transaction=True)
def test_request_scoped_http_feedback_from_earlier_window(demo, live_server, monkeypatch, settings):
    from replay.ct_evaluator import Handler, Server, SessionDelivery

    session, delivery = demo.session, demo.delivery
    window = register_next(session)
    event = claim(session.project.ct_outbox_events.get(kind="seal-window").pk)
    seal_window(event, window, ObjectStore(), timezone.now())
    assert register_next(session) == window
    count = 56  # The locked rank order includes delayed and missing S4 items.
    reserve(window, {"purpose": "verify", "round": 1, "count": count, "expires_at": demo.budget.deadline_at}, "b4:verify:1")
    request = window.label_requests.get()
    session.cursor = 1
    session.current_window = None
    original = requests.Session.post
    lose_response = True

    def callback(client, url, **kwargs):
        nonlocal lose_response
        if url == settings.RQ1_REPLAY_EVALUATOR_URL:
            return original(client, url, **kwargs)
        assert url == f"http://control-plane:8000/internal/ct/label-requests/{request.public_id}/feedback/"
        result = original(client, url.replace("http://control-plane:8000", live_server.url.replace("localhost", "127.0.0.1")), **kwargs)
        if lose_response:
            lose_response = False
            raise requests.ConnectionError
        return result

    monkeypatch.setattr(requests.Session, "post", callback)
    with Server(("127.0.0.1", 0), Handler) as server:
        server.key = settings.RQ1_REPLAY_EVALUATOR_KEY.encode()
        server.bundles = {session.checksum: delivery}
        server.session_delivery = SessionDelivery("http://control-plane:8000")
        settings.RQ1_REPLAY_EVALUATOR_URL = f"http://127.0.0.1:{server.server_port}/deliver"
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            keys = list(request.items.values_list("window_sample__sample_key", flat=True))
            available = delivery.source.labels.loc[keys, "available_at"]
            expected = int(available.between(0, 512).sum())
            assert 0 < expected < count
            with pytest.raises(OSError):
                deliver_feedback(session)
            assert Feedback.objects.count() == 1
            deliver_feedback(session)
            request.refresh_from_db()
            assert Feedback.objects.filter(source="evaluator", request_item__request=request).count() == expected
            token_hash = request.evaluator_token_hash
            assert token_hash
            deliver_feedback(session)
            request.refresh_from_db()
            assert request.evaluator_token_hash == token_hash
            window.sealed_at -= timedelta(seconds=300)
            window.save(update_fields=["sealed_at"])
            delivery.tokens.clear()
            deliver_feedback(session)
            demo.budget.refresh_from_db()
            final = int((available >= 0).sum())
            assert expected < final < count
            assert (demo.budget.verify_used, demo.budget.verify_held) == (final, count - final)
            assert demo.budget.ledger_entries.filter(entry_type="commit").count() == final
        finally:
            server.shutdown()
            thread.join()

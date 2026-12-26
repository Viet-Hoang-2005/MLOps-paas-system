import hashlib
import json
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from apps.ct.tests import test_core
from apps.deployment.builds.submission import _Source, inherit_input_rules

case = test_core.case


def test_inherit_champion_rules_without_masking_changed_recipe():
    storage = Mock()
    schema = {"properties": {"days": {"type": "number"}}}
    champion = dict(schema, **{"x-mlops-rules": {"days": {"type": "integer", "min": 1}}})
    files = {"champion": json.dumps(champion).encode(), "recipe": json.dumps(schema).encode()}
    storage.read.side_effect = files.__getitem__
    asset = SimpleNamespace(
        uri="champion", size_bytes=len(files["champion"]), checksum=hashlib.sha256(files["champion"]).hexdigest()
    )
    source = _Source("input_schema", "input_schema.json", "recipe")
    inherit_input_rules(source, asset, storage)
    assert source.uri == asset.uri and source.checksum == asset.checksum
    source.uri = "recipe"
    files["recipe"] = b'{"properties":{"other":{}}}'
    with pytest.raises(ValueError, match="schema"):
        inherit_input_rules(source, asset, storage)
    files["champion"] = json.dumps(schema).encode()
    asset.checksum = hashlib.sha256(files["champion"]).hexdigest()
    inherit_input_rules(source, asset, storage)
    assert source.uri == "recipe"


def test_baseline_stops_on_rejected_row(monkeypatch):
    from apps.ctconfig import baseline

    monkeypatch.setattr(baseline.snapshots, "iter_rows", lambda *_: [("a", {"days": 15}, 1)])
    run = Mock(inputs={})
    run.project.owner.tenant_id = "tenant"
    score = SimpleNamespace(
        ok=False, error_code="invalid_input", sample_key=baseline.sample_key("reference", "a"), positive_class_probability=None
    )
    with pytest.raises(baseline.service.Stop) as exc:
        baseline.write_split(run, SimpleNamespace(features=["days"]), Mock(), "reference", iter([score]))
    assert exc.value.reason == "baseline_input_rejected"


@pytest.mark.django_db
def test_candidate_build_stages_exact_champion_schema(case):
    from apps.ct import policy
    from apps.ct.models import MaintenanceRun
    from apps.ct.tests.test_automation import setup
    from apps.deployment.builds.submission import request_training_build
    from apps.deployment.tests.test_lock_free_io import GuardedStorage, completed_job

    deployment = setup(case)
    storage = GuardedStorage()
    job = completed_job(case.project, storage)
    raw = b'{"properties":{"days":{}}, "x-mlops-rules":{"days":{"type":"integer"}}}'
    asset = storage.put("champion/input_schema.json", raw)
    case.champion.artifacts.create(
        kind="input_schema", name="input_schema.json", uri=asset.uri, checksum=asset.checksum, size_bytes=len(raw)
    )
    output = storage.put("recipe/input_schema.json", b'{"properties":{"days":{}}}')
    schema = job.outputs.create(kind="file", relative_path="Metadata/input_schema.json", s3_uri=output.uri)
    job.artifact_selection["artifacts"]["input_schema"] = str(schema.public_id)
    job.save()
    MaintenanceRun.objects.create(
        project=case.project, training_job=job, expected_champion=case.champion, expected_deployment=deployment,
        decision=policy.record(case.window, "retrain", "fixture"),
    )
    build, _ = request_training_build(job=job, backend="docker", storage=storage)
    staged = build.input_assets.get(kind="input_schema")
    assert storage.read(staged.s3_uri) == raw
    assert staged.checksum == asset.checksum
    assert storage.read(output.uri) != raw


@pytest.mark.django_db
def test_candidate_baseline_reports_input_rejection(case, monkeypatch):
    from apps.ct import pipeline
    from apps.ct.tests.test_automation import claimed, make_candidate, setup

    run = make_candidate(case, setup(case))
    pipeline.start_step(run, "baseline")
    event = claimed(case, "maintenance", run.public_id)
    result = {"status": "error", "reason": "InputRejected"}
    monkeypatch.setattr(pipeline.gate, "inspect_or_dispatch", lambda *_: ("worker", result, ""))
    pipeline.observe_gate(event, run, Mock())
    run.refresh_from_db()
    assert (run.state, run.error_message) == ("failed", "baseline_input_rejected")

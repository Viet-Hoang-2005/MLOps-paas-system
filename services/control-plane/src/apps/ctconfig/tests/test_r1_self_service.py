import hashlib
import io
import json
from types import SimpleNamespace
from zipfile import ZipFile

import pytest

from apps.experiments.tests.test_candidate_replay import candidate_world, stage, world  # noqa: F401
from apps.training.jobs.models import TrainingJob
from apps.training.outputs.models import TrainingOutput
from apps.training.workspace.models import TrainingWorkspace
from common.contracts.tests.test_contracts import valid_example


class _MemStorage:
    bucket = "artifacts"

    def __init__(self):
        self.objects = {}

    def parse_uri(self, uri):
        body = uri.removeprefix("s3://")
        bucket, key = body.split("/", 1)
        return bucket, key

    def read(self, uri, max_bytes=None):
        return self.objects[uri]

    def put(self, key, raw, content_type="application/octet-stream", **kwargs):
        uri = f"s3://{self.bucket}/{key}"
        self.objects[uri] = raw
        return SimpleNamespace(uri=uri)

    def upload_fileobj(self, stream, key, **kwargs):
        uri = f"s3://{self.bucket}/{key}"
        self.objects[uri] = stream.read()
        return uri

    def compute_sha256(self, uri):
        return hashlib.sha256(self.objects[uri]).hexdigest()

    def presigned_get(self, uri, expires_in=900, *, public=False):
        return f"https://storage.test/{uri.removeprefix('s3://')}?expires={expires_in}&public={int(public)}"


def _put_json(storage, uri, payload):
    raw = json.dumps(payload).encode()
    storage.objects[uri] = raw
    return hashlib.sha256(raw).hexdigest(), len(raw)


def _make_workspace_job(project, storage, *, flavor, outputs_map, feature_order=("f1", "f2"), requirements="scikit-learn==1.7.2\n"):
    workspace = TrainingWorkspace.objects.create(owner=project.owner, entry_point="train.py", model_flavor=flavor)
    job = TrainingJob.objects.create(
        project=project, owner=project.owner, workspace=workspace, backend="docker", storage_layout="tenant",
        entry_point="train.py", input_revision=workspace.revision, model_flavor=flavor, status="completed",
        vcpu=2, memory_mb=4096, max_runtime_seconds=900, requirements_text=requirements,
    )
    from apps.training.jobs.storage_scope import expected_training_uris

    uris = expected_training_uris(job, storage.bucket)
    buf = io.BytesIO()
    with ZipFile(buf, "w") as zf:
        zf.writestr("train.py", b"print('ok')\n")
        zf.writestr("config.json", json.dumps({"label_column": "y"}).encode())
        zf.writestr("feature_schema.json", json.dumps({"feature_order": list(feature_order)}).encode())
        zf.writestr("requirements.txt", requirements.encode())
    storage.objects[uris["code"]] = buf.getvalue()
    job.code_snapshot_uri = uris["code"]
    job.output_uri = uris["output"]
    job.save(update_fields=["code_snapshot_uri", "output_uri"])
    for role, filename in outputs_map.items():
        group = "model" if role == "model" else "metadata"
        rel = f"Model/{filename}" if group == "model" else f"Metadata/{filename}"
        uri = f"{uris['output'].rstrip('/')}/{rel}"
        raw = b"{}" if filename.endswith(".json") else b"binary-model"
        storage.objects[uri] = raw
        TrainingOutput.objects.create(
            job=job, relative_path=rel, s3_uri=uri,
            checksum=hashlib.sha256(raw).hexdigest(), size_bytes=len(raw),
            metadata={"contract": 2, "group": group},
        )
    return job


@pytest.mark.django_db
def test_setup_readiness_endpoint_reports_missing_and_ready_artifacts(world, monkeypatch):  # noqa: F811
    from apps.ctconfig import bindings

    storage = _MemStorage()
    monkeypatch.setattr(bindings, "S3Storage", lambda: storage)
    url = f"/api/projects/{world.project.public_id}/ct/configurations/setup/"

    world.version.artifacts.all().delete()
    res = world.client.get(url)
    assert res.status_code == 200
    body = res.json()
    assert body["ready"] is False
    checks = {c["key"]: c for c in body["checks"]}
    assert checks["champion_serving"]["passed"] is True
    assert checks["input_schema"]["passed"] is False
    assert checks["calibration"]["passed"] is False

    base = f"s3://{storage.bucket}/users/{world.project.owner.tenant_id}/models/{world.project.public_id}/v1"
    for kind, payload in (
        ("input_schema", {"type": "object", "properties": {"f1": {"type": "number"}, "f2": {"type": "number"}}, "x-feature-order": ["f1", "f2"]}),
        ("label_mapping", {"0": "no", "1": "yes"}),
        ("calibration", {"calibration_version": "platt-v1", "method": "platt", "score_source": "predict_proba_logit", "decision_threshold": 0.45}),
    ):
        uri = f"{base}/{kind}.json"
        sha, size = _put_json(storage, uri, payload)
        world.version.artifacts.create(kind=kind, uri=uri, checksum=sha, size_bytes=size)
    ref_uri = f"{base}/reference.csv"
    storage.objects[ref_uri] = b"f1,f2,y\n1,2,yes\n"
    world.version.artifacts.create(
        kind="reference_data", uri=ref_uri,
        checksum=hashlib.sha256(b"f1,f2,y\n1,2,yes\n").hexdigest(), size_bytes=16,
    )

    ready_res = world.client.get(f"{url}?version_id={world.version.public_id}")
    assert ready_res.status_code == 200
    ready_body = ready_res.json()
    assert ready_body["ready"] is True
    ready_checks = {c["key"]: c for c in ready_body["checks"]}
    assert all(ready_checks[k]["passed"] for k in ("champion_serving", "input_schema", "label_mapping", "calibration", "threshold", "reference_data"))


@pytest.mark.django_db
def test_generalized_sklearn_predict_proba_and_pytorch_transformer_recipes(candidate_world, settings, monkeypatch):  # noqa: F811
    from apps.ct import recipes

    settings.TRAINING_GPU_ENABLED = True
    storage = _MemStorage()
    monkeypatch.setattr(recipes, "S3Storage", lambda: storage)
    url = f"/api/projects/{candidate_world.project.public_id}/ct/configurations/recipes/"
    val_url = f"{url}validate/"

    features = candidate_world.dataset.document["columns"]["features"]["order"]

    # 1. Random Forest (sklearn + predict_proba_logit + small profile + transformer)
    rf_outputs = {
        "model": "rf.joblib", "input_schema": "input_schema.json", "label_mapping": "label_mapping.json",
        "calibration": "calibration.json", "metrics": "metrics.json", "transformer": "preprocessor.skops",
    }
    rf_job = _make_workspace_job(candidate_world.project, storage, flavor="sklearn", outputs_map=rf_outputs, feature_order=features)
    rf_doc = valid_example("training.recipe", "bank-marketing-hgb")
    rf_doc["algorithm"] = "random_forest"
    rf_doc["workspace"]["snapshot_id"] = str(rf_job.public_id)
    rf_doc["outputs"] = rf_outputs
    rf_doc["calibration"] = {"method": "platt", "score_source": "predict_proba_logit"}
    rf_doc["resources"] = {"cpu_profile": "small", "max_runtime_seconds": 900}

    val = candidate_world.client.post(val_url, {"document": rf_doc, "dataset_id": str(candidate_world.dataset.public_id)}, format="json")
    assert val.status_code == 200 and val.json()["valid"] is True, val.json()

    frozen = candidate_world.client.post(url, rf_doc, format="json")
    assert frozen.status_code == 201, frozen.json()
    assert frozen.json()["document"]["algorithm"] == "random_forest"
    assert frozen.json()["document"]["outputs"]["transformer"] == "preprocessor.skops"

    # 2. PyTorch + transformer + large profile
    pt_outputs = {
        "model": "model.pt", "input_schema": "input_schema.json", "label_mapping": "label_mapping.json",
        "calibration": "calibration.json", "metrics": "metrics.json", "transformer": "preprocessor.skops",
    }
    pt_job = _make_workspace_job(candidate_world.project, storage, flavor="pytorch", outputs_map=pt_outputs, feature_order=features)
    pt_doc = valid_example("training.recipe", "baf-mlp")
    pt_doc["workspace"]["snapshot_id"] = str(pt_job.public_id)
    pt_doc["outputs"] = pt_outputs
    pt_doc["resources"] = {"cpu_profile": "large", "max_runtime_seconds": 900, "accelerator_type": "none", "accelerator_model": ""}

    frozen_pt = candidate_world.client.post(url, pt_doc, format="json")
    assert frozen_pt.status_code == 201, frozen_pt.json()
    assert frozen_pt.json()["document"]["flavor"] == "pytorch"
    assert recipes.required_seconds(pt_doc) > recipes.required_seconds(rf_doc)


@pytest.mark.django_db
def test_dataset_schema_returns_reference_artifacts_and_retry_requeues_failed(world, monkeypatch, django_capture_on_commit_callbacks):  # noqa: F811
    from apps.catalog.datasets import service, tasks

    storage = _MemStorage()
    monkeypatch.setattr(service, "S3Storage", lambda: storage)
    base = f"s3://{storage.bucket}/users/{world.project.owner.tenant_id}/models/{world.project.public_id}/v1"
    schema_uri = f"{base}/input_schema.json"
    sha, size = _put_json(storage, schema_uri, {"type": "object", "properties": {"f1": {"type": "number"}}, "x-feature-order": ["f1"]})
    world.version.artifacts.all().delete()
    world.version.artifacts.create(kind="input_schema", uri=schema_uri, checksum=sha, size_bytes=size)
    ref_uri = f"{base}/train_ref.csv"
    world.version.artifacts.create(kind="reference_data", uri=ref_uri, checksum="a" * 64, size_bytes=42)

    schema_res = world.client.get(f"/api/projects/{world.project.public_id}/datasets/schema/{world.version.public_id}/")
    assert schema_res.status_code == 200
    refs = schema_res.json()["reference_artifacts"]
    assert len(refs) == 1 and refs[0]["file_name"] == "train_ref.csv" and refs[0]["size_bytes"] == 42
    assert refs[0]["download_url"].startswith("https://storage.test/")

    ds = world.dataset
    ds.state = "failed"
    ds.verified = True
    ds.document = {"kind": "dataset", "schema_version": 1}
    ds.save(update_fields=["state", "verified", "document"])

    queued = []
    monkeypatch.setattr(tasks.validate_dataset, "delay", lambda *args: queued.append(args))
    retry_url = f"/api/projects/{world.project.public_id}/datasets/{ds.public_id}/retry/"
    with django_capture_on_commit_callbacks(execute=True):
        res = world.client.post(retry_url, {"expected_version": ds.version}, format="json", HTTP_IDEMPOTENCY_KEY="retry-key-1")
    assert res.status_code == 200, res.json()
    assert res.json()["state"] == "validating"
    assert len(queued) == 1


@pytest.mark.django_db
def test_manual_rollback_instant_and_redeploy(candidate_world, monkeypatch):  # noqa: F811
    from apps.ct import publication
    from apps.deployment.serving import rollout

    run = stage(candidate_world)
    session = candidate_world.session
    previous = candidate_world.project.active_deployment
    run.previous_deployment = previous
    run.state = "verifying_cutover"
    run.save(update_fields=["previous_deployment", "state"])
    candidate_world.project.active_deployment = run.deployment
    candidate_world.project.save(update_fields=["active_deployment"])

    cand_url = f"/api/experiments/replays/{session.public_id}/candidate/"
    view_before = candidate_world.client.get(cand_url).json()
    assert view_before["can_rollback"] is True and view_before["rollback_mode"] == "instant"

    monkeypatch.setattr(publication, "runtime_healthy", lambda dep: True)
    stopped = []
    monkeypatch.setattr("apps.deployment.serving.rollout_tasks.claim_deployment_stop", lambda proj, dep: stopped.append(dep.pk))
    monkeypatch.setattr(publication, "enqueue", lambda *args, **kwargs: None)

    rb_url = f"/api/experiments/replays/{session.public_id}/rollback/"
    rb_res = candidate_world.client.post(rb_url, {"run_id": str(run.public_id)}, format="json")
    assert rb_res.status_code == 200, rb_res.json()
    assert rb_res.json()["state"] == "rolled_back"
    assert rb_res.json()["manual_rollback"]["mode"] == "instant"
    candidate_world.project.refresh_from_db()
    assert candidate_world.project.active_deployment_id == previous.pk
    assert run.deployment.pk in stopped

    run.state = "applied"
    run.error_message = ""
    run.recipe = {k: v for k, v in run.recipe.items() if k != "manual_rollback"}
    run.save(update_fields=["state", "error_message", "recipe"])
    candidate_world.project.active_deployment = run.deployment
    candidate_world.project.save(update_fields=["active_deployment"])
    previous.status = "stopped"
    previous.save(update_fields=["status"])

    view_applied = candidate_world.client.get(cand_url).json()
    assert view_applied["can_rollback"] is True and view_applied["rollback_mode"] == "redeploy"

    redeployed = []
    fake_dep = SimpleNamespace(public_id="11111111-1111-1111-1111-111111111111")
    monkeypatch.setattr(rollout, "request_deployment", lambda build, backend, staging=False: (redeployed.append((build.pk, staging)), fake_dep)[1])
    rb2 = candidate_world.client.post(rb_url, {"run_id": str(run.public_id)}, format="json")
    assert rb2.status_code == 200, rb2.json()
    assert rb2.json()["state"] == "rolled_back"
    assert rb2.json()["manual_rollback"]["mode"] == "redeploy"
    assert redeployed == [(previous.build_id, False)]

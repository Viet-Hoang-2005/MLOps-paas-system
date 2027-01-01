import io
import json
import logging
import pickle
import subprocess
import sys
import tarfile
import zipfile
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from src import tasks as cli


class StreamResponse:
    def __init__(self, chunks=None, status_code=200, text=""):
        self.chunks = chunks or []
        self.status_code = status_code
        self.text = text

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def iter_content(self, chunk_size):
        return iter(self.chunks)

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError("http")


def test_presigned_download_and_upload(monkeypatch, tmp_path):
    monkeypatch.setattr(cli.requests, "get", lambda *a, **k: StreamResponse([b"a", b"b"]))
    destination = tmp_path / "artifact.bin"
    cli.download_presigned_file("http://get", destination)
    assert destination.read_bytes() == b"ab"
    response = StreamResponse()
    put = Mock(return_value=response)
    monkeypatch.setattr(cli.requests, "put", put)
    cli.upload_presigned_file("http://put", destination)
    put.assert_called_once()
    with pytest.raises(ValueError):
        cli.download_presigned_file("", destination)
    with pytest.raises(ValueError):
        cli.upload_presigned_file("", destination)


def test_safe_extract_tar_and_zip(tmp_path):
    source = tmp_path / "source.txt"
    source.write_text("ok")
    archive = tmp_path / "ok.tar.gz"
    with tarfile.open(archive, "w:gz") as handle:
        handle.add(source, arcname="model/model.pkl")
    cli.safe_extract_tar(archive, tmp_path / "tar-out")
    assert (tmp_path / "tar-out/model/model.pkl").exists()
    bad = tmp_path / "bad.tar.gz"
    with tarfile.open(bad, "w:gz") as handle:
        info = tarfile.TarInfo("../escape")
        info.size = 1
        handle.addfile(info, io.BytesIO(b"x"))
    with pytest.raises(ValueError, match="unsafe"):
        cli.safe_extract_tar(bad, tmp_path / "bad-out")
    bad_zip = tmp_path / "bad.zip"
    with zipfile.ZipFile(bad_zip, "w") as handle:
        handle.writestr("../escape", "x")
    with pytest.raises(ValueError, match="unsafe"):
        cli.safe_extract_zip(bad_zip, tmp_path / "zip-out")
    sibling_zip = tmp_path / "sibling.zip"
    with zipfile.ZipFile(sibling_zip, "w") as handle:
        handle.writestr("../zip-outside/file", "x")
    with pytest.raises(ValueError, match="unsafe"):
        cli.safe_extract_zip(sibling_zip, tmp_path / "zip-out")


def test_safe_extract_tar_rejects_links(tmp_path):
    archive = tmp_path / "link.tar.gz"
    with tarfile.open(archive, "w:gz") as handle:
        info = tarfile.TarInfo("link")
        info.type = tarfile.SYMTYPE
        info.linkname = "target"
        handle.addfile(info)
    with pytest.raises(ValueError, match="links"):
        cli.safe_extract_tar(archive, tmp_path / "out")


def test_webhook_headers_and_post(monkeypatch):
    monkeypatch.setattr("src.io.time.sleep", Mock())
    monkeypatch.setenv("CONTROL_PLANE_WEBHOOK_SECRET", "secret")
    assert cli.webhook_headers() == {"Authorization": "Bearer secret"}
    post = Mock(return_value=SimpleNamespace(status_code=200, text=""))
    monkeypatch.setattr(cli.requests, "post", post)
    cli.post_webhook("http://callback", {"status": "success"})
    assert post.call_args.kwargs["headers"]["Authorization"] == "Bearer secret"
    assert post.call_args.kwargs["headers"]["Idempotency-Key"].startswith("build-")
    post.return_value = SimpleNamespace(status_code=500, text="bad")
    with pytest.raises(RuntimeError, match="could not be delivered"):
        cli.post_webhook("http://callback", {})
    post.reset_mock()
    with pytest.raises(RuntimeError, match="URL is required"):
        cli.post_webhook("", {})
    post.assert_not_called()


def fake_docker_client():
    client = Mock()
    client.api.build.return_value = [{"stream": "done"}]
    client.images.push.return_value = [{"status": "pushed"}]
    return client


def test_configured_image_reference_uses_project_repository_and_build_tag(monkeypatch):
    monkeypatch.setenv("PROJECT_ID", "project-uuid")
    monkeypatch.setenv("BUILD_ID", "build-uuid")
    monkeypatch.delenv("IMAGE_REPOSITORY", raising=False)
    monkeypatch.delenv("IMAGE_TAG", raising=False)
    monkeypatch.delenv("HARBOR_REGISTRY_URL", raising=False)

    assert cli.configured_image_reference() == "image-project-uuid:build-build-uuid"


@pytest.mark.parametrize(
    "builder,base_fragment",
    [
        (cli.build_custom_image, "machine-learning-serving"),
        (cli.build_bento_image, "deep-learning-serving"),
    ],
)
def test_docker_builders(monkeypatch, tmp_path, builder, base_fragment):
    client = fake_docker_client()
    monkeypatch.setattr(cli.docker, "from_env", lambda: client)
    monkeypatch.setenv("HARBOR_REGISTRY_URL", "registry.example")
    monkeypatch.setenv("HARBOR_USERNAME", "user")
    monkeypatch.setenv("HARBOR_PASSWORD", "pass")
    monkeypatch.setenv("HARBOR_USER_PROJECT", "models")
    monkeypatch.setenv("PROJECT_ID", "project-uuid")
    monkeypatch.setenv("BUILD_ID", "build-uuid")
    monkeypatch.setenv("IMAGE_REPOSITORY", "registry.example/models/image-project-uuid")
    monkeypatch.setenv("IMAGE_TAG", "build-build-uuid")
    builder(tmp_path, "VERSION", "TENANT", "numpy")
    assert base_fragment in (tmp_path / "Dockerfile").read_text()
    client.login.assert_called_once()
    client.images.push.assert_called_once()
    assert client.api.build.call_args.kwargs["tag"] == ("registry.example/models/image-project-uuid:build-build-uuid")


def test_docker_builder_raises_build_error(monkeypatch, tmp_path):
    client = fake_docker_client()
    client.api.build.return_value = [{"errorDetail": {"message": "broken"}}]
    monkeypatch.setattr(cli.docker, "from_env", lambda: client)
    with pytest.raises(RuntimeError, match="broken"):
        cli.build_custom_image(tmp_path, "m", "t", "")


def test_parse_conda_pip_requirements(tmp_path):
    conda = tmp_path / "conda.yaml"
    conda.write_text("dependencies:\n  - python=3.10\n  - pip:\n      - numpy==1\n      - pandas\n")
    assert cli.parse_conda_pip_requirements(conda) == ["numpy==1", "pandas"]


def configure_build(monkeypatch, tmp_path, flavor="sklearn", source_type="manual_upload"):
    monkeypatch.setenv("FLAVOR", flavor)
    monkeypatch.setenv("SOURCE_TYPE", source_type)
    monkeypatch.setenv("SOURCE_DOWNLOAD_URL", "http://source")
    monkeypatch.setenv("OUTPUT_UPLOAD_URL", "http://output")
    monkeypatch.setenv("BUILD_WORKSPACE_DIR", str(tmp_path))
    monkeypatch.setenv("TENANT_ID", "tenant")
    if source_type == "manual_upload":
        monkeypatch.setenv("SOURCE_ARTIFACT_NAME", "model.pkl")


# Artifacts are scanned with an allowlist and unparseable bytes are rejected, so fakes must be real pickles.
ARTIFACT_BYTES = pickle.dumps({"weights": [1.0, 2.0]})
VALID_MLMODEL = """\
flavors:
  python_function:
    loader_module: mlflow.sklearn
"""


def stub_package_helpers(monkeypatch):
    def download(url, path):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(ARTIFACT_BYTES)

    def save(model, flavor, package_dir, requirements):
        package_dir.mkdir(parents=True, exist_ok=True)
        (package_dir / "MLmodel").write_text(VALID_MLMODEL)

    monkeypatch.setattr(cli, "download_presigned_file", download)
    monkeypatch.setattr(cli, "upload_presigned_file", Mock())
    monkeypatch.setattr(cli, "load_model", lambda *a: "model")
    monkeypatch.setattr(cli, "save_mlflow_model", save)


@pytest.mark.parametrize(
    "flavor,base",
    [
        ("sklearn", "machine-learning-serving"),
        ("pytorch", "deep-learning-serving"),
    ],
)
@pytest.mark.parametrize("engine", ["buildkit", "kaniko"])
def test_run_build_task_prepares_remote_build_context(monkeypatch, tmp_path, flavor, base, engine):
    configure_build(monkeypatch, tmp_path, flavor)
    monkeypatch.setenv("BUILD_ENGINE", engine)
    stub_package_helpers(monkeypatch)
    cli.run_build_task("version", "http://callback")
    assert base in (tmp_path / "Dockerfile").read_text()
    payload = json.loads((tmp_path / "webhook_payload.json").read_text())
    assert payload["status"] == "success" and payload["build_id"] == "version"


def test_run_build_task_includes_uploaded_label_mapping(monkeypatch, tmp_path):
    configure_build(monkeypatch, tmp_path)
    monkeypatch.setenv("BUILD_ENGINE", "buildkit")
    monkeypatch.setenv("LABEL_MAPPING_DOWNLOAD_URL", "http://mapping")
    monkeypatch.setenv("LABEL_MAPPING_FILENAME", "label_classes_v1.json")
    stub_package_helpers(monkeypatch)

    cli.run_build_task("version", "http://callback")

    assert (tmp_path / "model" / "label_classes_v1.json").read_bytes() == ARTIFACT_BYTES
    with zipfile.ZipFile(tmp_path / "model-package.zip") as archive:
        assert "model/label_classes_v1.json" in archive.namelist()


@pytest.mark.parametrize("label_mapping, message", [
    ("", "requires a binary label_mapping.json"),
    ("http://mapping", "Calibration checksum mismatch"),
])
def test_run_build_task_rejects_invalid_calibration_input(monkeypatch, tmp_path, label_mapping, message):
    configure_build(monkeypatch, tmp_path)
    monkeypatch.setenv("CALIBRATION_DOWNLOAD_URL", "http://calibration")
    monkeypatch.setenv("CALIBRATION_CHECKSUM", "0" * 64)
    monkeypatch.setenv("LABEL_MAPPING_DOWNLOAD_URL", label_mapping)
    stub_package_helpers(monkeypatch)
    monkeypatch.setattr(cli, "download_presigned_file", lambda url, path, **kwargs: path.write_bytes(ARTIFACT_BYTES))

    with pytest.raises(ValueError, match=message):
        cli.run_build_task("version", "http://callback")
    cli.upload_presigned_file.assert_not_called()


def test_run_build_task_checks_pytorch_logits_when_calibrated(monkeypatch, tmp_path):
    import hashlib

    configure_build(monkeypatch, tmp_path, flavor="pytorch")
    monkeypatch.setenv("SOURCE_ARTIFACT_NAME", "model.pt")
    mapping = {"0": "Legitimate", "1": "Fraud"}
    params = {"temperature": 1.5, "decision_threshold": 0.5}
    identity = json.dumps(
        {
            "model_sha256": hashlib.sha256(ARTIFACT_BYTES).hexdigest(),
            "class_mapping": mapping,
            "parameters": params,
        },
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    cal_bytes = json.dumps({**params, "calibration_version": f"v1-{hashlib.sha256(identity).hexdigest()}"}).encode()
    map_bytes = json.dumps(mapping).encode("utf-8")

    monkeypatch.setenv("CALIBRATION_DOWNLOAD_URL", "http://calibration")
    monkeypatch.setenv("CALIBRATION_CHECKSUM", hashlib.sha256(cal_bytes).hexdigest())
    monkeypatch.setenv("LABEL_MAPPING_DOWNLOAD_URL", "http://mapping")
    stub_package_helpers(monkeypatch)

    def download(url, path, **kwargs):
        data = cal_bytes if url == "http://calibration" else map_bytes if url == "http://mapping" else ARTIFACT_BYTES
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    monkeypatch.setattr(cli, "download_presigned_file", download)
    monkeypatch.setattr(
        cli,
        "check_pytorch_logit_model",
        Mock(side_effect=ValueError("Temperature scaling requires raw PyTorch logits")),
    )

    with pytest.raises(ValueError, match="raw PyTorch logits"):
        cli.run_build_task("version", "http://callback")
    cli.upload_presigned_file.assert_not_called()


def test_run_build_task_docker_posts_callback(monkeypatch, tmp_path):
    configure_build(monkeypatch, tmp_path)
    monkeypatch.delenv("BUILD_ENGINE", raising=False)
    stub_package_helpers(monkeypatch)
    build = Mock()
    webhook = Mock()
    monkeypatch.setattr(cli, "build_custom_image", build)
    monkeypatch.setattr(cli, "post_webhook", webhook)
    cli.run_build_task("version", "http://callback")
    build.assert_called_once()
    assert webhook.call_args.args[1]["status"] == "success"


def test_run_build_task_installs_user_requirements(monkeypatch, tmp_path):
    configure_build(monkeypatch, tmp_path)
    monkeypatch.setenv("REQUIREMENTS_TEXT", "scikit-learn==1.6.1\npandas==2.3.3\n")
    stub_package_helpers(monkeypatch)
    pip_install = Mock(return_value=0)
    monkeypatch.setattr(cli.pip_stream, "install", pip_install)
    build = Mock()
    webhook = Mock()
    monkeypatch.setattr(cli, "build_custom_image", build)
    monkeypatch.setattr(cli, "post_webhook", webhook)

    cli.run_build_task("version", "http://callback")

    assert pip_install.called
    installed_cmd = pip_install.call_args.args[0]
    assert installed_cmd[:4] == [sys.executable, "-u", "-m", "pip"]
    assert "--progress-bar" in installed_cmd
    req_file_path = tmp_path / "validation-requirements.txt"
    assert req_file_path.exists()
    assert "scikit-learn==1.6.1" in req_file_path.read_text()


def test_run_build_task_training_job_pytorch(monkeypatch, tmp_path):
    configure_build(monkeypatch, tmp_path, flavor="pytorch", source_type="training_job")
    monkeypatch.setenv("SOURCE_ARTIFACT_NAME", "selected.pt")
    monkeypatch.setenv("BUILD_ENGINE", "buildkit")
    stub_package_helpers(monkeypatch)
    load = Mock(return_value="model")
    monkeypatch.setattr(cli, "load_model", load)
    (tmp_path / "other.pt").write_bytes(ARTIFACT_BYTES)
    (tmp_path / "label_mapping.json").write_text('{"0":"ignored"}')
    private = tmp_path / "_mlops"
    private.mkdir()
    (private / "metrics.json").write_text('{"ignored":1}')
    cli.run_build_task("pytorch-baf-build", "http://callback")
    load.assert_called_once_with(tmp_path / "selected.pt", "pytorch")
    dockerfile = (tmp_path / "Dockerfile").read_text()
    assert "deep-learning-serving" in dockerfile
    payload = json.loads((tmp_path / "webhook_payload.json").read_text())
    assert payload["status"] == "success"
    assert payload["build_id"] == "pytorch-baf-build"
    assert payload["package_manifest"]["flavor"] == "pytorch"
    assert payload["package_manifest"]["source_artifact"] == "selected.pt"
    assert "metrics_summary" not in payload
    with zipfile.ZipFile(tmp_path / "model-package.zip") as archive:
        assert not any("_mlops" in name or "label_mapping" in name or "other.pt" in name for name in archive.namelist())


def test_run_build_task_validates_environment(monkeypatch):
    for name in (
        "FLAVOR",
        "SOURCE_DOWNLOAD_URL",
        "SOURCE_ARTIFACT_NAME",
        "OUTPUT_UPLOAD_URL",
    ):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("SOURCE_TYPE", "manual_upload")
    with pytest.raises(ValueError, match="Missing required"):
        cli.run_build_task("m", "callback")


def test_run_notify_task(monkeypatch, tmp_path):
    payload = {"build_id": "m", "status": "success"}
    (tmp_path / "webhook_payload.json").write_text(json.dumps(payload))
    post = Mock()
    monkeypatch.setattr(cli, "post_webhook", post)
    cli.run_notify_task(str(tmp_path), "callback")
    post.assert_called_once_with("callback", payload)
    with pytest.raises(FileNotFoundError):
        cli.run_notify_task(str(tmp_path / "missing"), "callback")


def configure_zip_task(monkeypatch, tmp_path, remote=False):
    monkeypatch.setenv("SOURCE_DOWNLOAD_URL", "http://source")
    monkeypatch.setenv("SOURCE_ARTIFACT_NAME", "package.zip")
    monkeypatch.setenv("OUTPUT_UPLOAD_URL", "http://package-output")
    monkeypatch.setenv("BUILD_WORKSPACE_DIR", str(tmp_path))
    monkeypatch.setenv("TENANT_ID", "tenant")
    if remote:
        monkeypatch.setenv("BUILD_ENGINE", "buildkit")
    else:
        monkeypatch.delenv("BUILD_ENGINE", raising=False)

    def download(url, destination, **kwargs):
        if url == "http://schema":
            assert kwargs["max_bytes"] == 4 * 1024**2
            destination.write_bytes(b'{"properties":{"x":{}},"x-mlops-rules":{"x":{"type":"number"}}}')
            return
        with zipfile.ZipFile(destination, "w") as archive:
            archive.writestr("model/MLmodel", VALID_MLMODEL)
            archive.writestr("model/requirements.txt", "numpy==1.26.4\nmlflow==3.11.1\n")

    monkeypatch.setattr(cli, "download_presigned_file", download)
    monkeypatch.setattr(cli, "upload_presigned_file", Mock())
    monkeypatch.setattr(
        cli.subprocess,
        "run",
        Mock(return_value=subprocess.CompletedProcess([], 0, "", "")),
    )
    monkeypatch.setattr(cli.mlflow.pyfunc, "load_model", Mock(return_value=object()))


def test_run_test_zip_task_docker(monkeypatch, tmp_path):
    configure_zip_task(monkeypatch, tmp_path)
    build = Mock()
    webhook = Mock()
    monkeypatch.setattr(cli, "build_custom_image", build)
    monkeypatch.setattr(cli, "post_webhook", webhook)
    cli.run_test_zip_task("version", "callback")
    build.assert_called_once()
    assert webhook.call_args.args[1]["task_type"] == "TEST_ZIP"


def test_run_test_zip_task_buildkit(monkeypatch, tmp_path):
    configure_zip_task(monkeypatch, tmp_path, remote=True)
    monkeypatch.setenv("INPUT_SCHEMA_DOWNLOAD_URL", "http://schema")
    cli.run_test_zip_task("version", "callback")
    payload = json.loads((tmp_path / "webhook_payload.json").read_text())
    assert payload["task_type"] == "TEST_ZIP"
    assert "MLOPS_HAS_INPUT_RULES=1" in (tmp_path / "Dockerfile").read_text()
    assert "machine-learning-serving" in (tmp_path / "Dockerfile").read_text()
    assert "mlflow" not in (tmp_path / "requirements.txt").read_text()
    with zipfile.ZipFile(tmp_path / "package.zip") as archive:
        assert archive.read("model/requirements.txt").decode() == "numpy==1.26.4\nmlflow==3.11.1\n"
    assert (tmp_path / "validation-requirements.txt").read_text() == "numpy==1.26.4\n"


@pytest.mark.parametrize("remote", [False, True])
def test_zip_package_is_persisted_before_build_success(monkeypatch, tmp_path, remote):
    configure_zip_task(monkeypatch, tmp_path, remote=remote)
    events = []
    monkeypatch.setattr(cli.mlflow.pyfunc, "load_model", lambda _: events.append("validated"))

    def upload(url, path):
        assert url == "http://package-output"
        assert path.read_bytes() == (tmp_path / "package.zip").read_bytes()
        with zipfile.ZipFile(path) as archive:
            assert "model/MLmodel" in archive.namelist()
        assert not (tmp_path / "webhook_payload.json").exists()
        events.append("persisted")

    monkeypatch.setattr(cli, "upload_presigned_file", upload)
    monkeypatch.setattr(cli, "build_custom_image", lambda *args: events.append("built"))
    monkeypatch.setattr(cli, "post_webhook", lambda *args: events.append("notified"))
    cli.run_test_zip_task("version", "callback")
    assert events == (["validated", "persisted"] if remote else ["validated", "persisted", "built", "notified"])


@pytest.mark.parametrize("remote", [False, True])
def test_zip_upload_failure_cannot_signal_success(monkeypatch, tmp_path, remote):
    configure_zip_task(monkeypatch, tmp_path, remote=remote)
    monkeypatch.setattr(cli, "upload_presigned_file", Mock(side_effect=RuntimeError("upload failed")))
    build = Mock()
    webhook = Mock()
    monkeypatch.setattr(cli, "build_custom_image", build)
    monkeypatch.setattr(cli, "post_webhook", webhook)
    with pytest.raises(RuntimeError, match="upload failed"):
        cli.run_test_zip_task("version", "callback")
    build.assert_not_called()
    webhook.assert_not_called()
    assert not (tmp_path / "webhook_payload.json").exists()


def test_zip_missing_upload_url_fails_before_download(monkeypatch, tmp_path):
    configure_zip_task(monkeypatch, tmp_path)
    monkeypatch.delenv("OUTPUT_UPLOAD_URL")
    download = Mock()
    monkeypatch.setattr(cli, "download_presigned_file", download)
    with pytest.raises(ValueError, match="Missing presigned package upload URL"):
        cli.run_test_zip_task("version", "callback")
    download.assert_not_called()


def test_redis_log_handler(monkeypatch):
    client = Mock()
    monkeypatch.setattr(cli.redis, "from_url", lambda _: client)
    handler = cli.RedisLogHandler("redis://test", "m")
    handler.setFormatter(logging.Formatter("%(message)s"))
    handler.emit(logging.LogRecord("x", logging.INFO, "", 1, "hello", (), None))
    client.rpush.assert_called_once_with("build_logs:m", "hello")
    client.expire.assert_called_once_with("build_logs:m", 3600)


def test_main_dispatch_and_failure(monkeypatch, tmp_path):
    logger = Mock()
    monkeypatch.setattr(cli, "setup_logger", lambda _: logger)
    monkeypatch.setenv("BUILD_ID", "m")
    monkeypatch.setenv("TASK_TYPE", "NOTIFY_BUILD")
    monkeypatch.setenv("BUILD_WORKSPACE_DIR", str(tmp_path))
    run = Mock()
    monkeypatch.setattr(cli, "run_notify_task", run)
    cli.main()
    run.assert_called_once()
    monkeypatch.setattr(cli, "run_notify_task", Mock(side_effect=RuntimeError("bad")))
    webhook = Mock()
    monkeypatch.setattr(cli, "post_webhook", webhook)
    monkeypatch.delenv("CONTROL_PLANE_WEBHOOK_SECRET", raising=False)
    with pytest.raises(SystemExit):
        cli.main()
    # A step without the callback secret leaves failure reporting to the workflow exit handler.
    webhook.assert_not_called()
    monkeypatch.setenv("CONTROL_PLANE_WEBHOOK_SECRET", "fixture-secret")
    with pytest.raises(SystemExit):
        cli.main()
    assert webhook.call_args.args[1]["status"] == "error"
    assert webhook.call_args.args[1]["build_id"] == "m"


def test_serving_base_image_resolution():
    assert cli.serving_base_image("machine-learning-serving", environment={}) == (
        "mlops-paas-machine-learning-serving:local"
    )
    assert cli.serving_base_image(
        "deep-learning-serving",
        environment={"LOCAL_IMAGE_PREFIX": "tnvhoang/", "LOCAL_IMAGE_TAG": "v2"},
    ) == "tnvhoang/mlops-paas-deep-learning-serving:v2"
    assert cli.serving_base_image(
        "machine-learning-serving",
        harbor_url="registry.example.com",
        environment={},
    ) == "registry.example.com/mlops-paas/machine-learning-serving:latest"
    assert cli.serving_base_image(
        "machine-learning-serving",
        harbor_url="registry.example.com",
        environment={"ML_SERVING_BASE_IMAGE": "registry.example.com/mlops-paas/machine-learning-serving:abc123"},
    ) == "registry.example.com/mlops-paas/machine-learning-serving:abc123"
    assert cli.serving_base_image(
        "deep-learning-serving",
        environment={"DL_SERVING_BASE_IMAGE": "registry.example.com/mlops-paas/deep-learning-serving:def456"},
    ) == "registry.example.com/mlops-paas/deep-learning-serving:def456"


def test_resolve_build_platform():
    from src.image_build import resolve_build_platform

    client = SimpleNamespace(
        images=SimpleNamespace(get=lambda _: SimpleNamespace(attrs={"Os": "linux", "Architecture": "amd64"}))
    )
    assert resolve_build_platform(client, "tnvhoang/mlops-paas-machine-learning-serving:local", environment={}) == (
        "linux/amd64"
    )
    assert resolve_build_platform(
        client,
        "tnvhoang/mlops-paas-machine-learning-serving:local",
        environment={"DOCKER_DEFAULT_PLATFORM": "linux/arm64"},
    ) == "linux/arm64"
    missing_client = SimpleNamespace(images=SimpleNamespace(get=Mock(side_effect=RuntimeError("not local"))))
    assert resolve_build_platform(missing_client, "registry/base:tag", environment={}) is None

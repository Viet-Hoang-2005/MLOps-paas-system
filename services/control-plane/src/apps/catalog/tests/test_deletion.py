from types import SimpleNamespace

import pytest
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APIClient

from apps.catalog.models import ModelProject
from apps.catalog.projects.deletion import finalize_project_deletion, project_cleanup_manifest
from apps.deployment.models import Build, Deployment, Endpoint
from apps.registry.models import ModelVersion
from apps.training.tests.factories import training_job
from infrastructure.execution.cleanup_backends import DockerProjectCleanupBackend


class FakeStorage:
    def __init__(self):
        self.prefixes = []

    def delete_prefix(self, prefix):
        self.prefixes.append(prefix)


@pytest.mark.django_db
@pytest.mark.parametrize("state", ["ready", "running", "paused", "completed", "failed"])
def test_project_cleanup_removes_protected_matrix_scenarios(monkeypatch, state):
    from uuid import uuid4

    from apps.catalog.projects.deletion import stop_project_replay
    from apps.experiments.models import MATRIX_TERMINAL

    owner = get_user_model().objects.create_user("matrix-delete@example.test")
    project = ModelProject.objects.create(owner=owner, name="Delete", deletion_state="deleting", is_active=False)
    scenario = project.replay_scenarios.create(checksum="a" * 64, manifest={})
    revision = uuid4()
    matrix = project.replay_matrices.create(baseline_policy_revision_id=revision, state=state)
    cell = matrix.cells.create(
        ordinal=1, policy_revision_id=revision, policy_revision_number=1, scenario_input=scenario, seed=1,
    )
    monkeypatch.setattr("infrastructure.redis.redis_client", lambda: SimpleNamespace(delete=lambda *keys: None))

    assert stop_project_replay(project)
    matrix.refresh_from_db()
    cell.refresh_from_db()
    assert matrix.state == (state if state in MATRIX_TERMINAL else "stopped")
    if state not in MATRIX_TERMINAL:
        assert cell.state == "stopped"
    storage = FakeStorage()
    project_pk = project.pk
    finalize_project_deletion(project, storage=storage)
    assert len(storage.prefixes) == 2
    assert not ModelProject.objects.filter(pk=project_pk).exists()


@pytest.mark.django_db
def test_project_cleanup_removes_project_notifications_and_rejects_late_reports(monkeypatch):
    from apps.notifications.delivery import create_notification
    from apps.notifications.models import Notification

    owner = get_user_model().objects.create_user("notifications-owner@example.test")
    recipient = get_user_model().objects.create_user("notifications-recipient@example.test")
    project = ModelProject.objects.create(owner=owner, name="Delete", deletion_state="deleting", is_active=False)
    other = ModelProject.objects.create(owner=owner, name="Keep")
    deleted_id = str(project.public_id)
    for user in (owner, recipient):
        assert create_notification(user, title="Delete", message="Project", metadata={"project_id": deleted_id})
    keep = create_notification(owner, title="Keep", message="Other Project", metadata={"project_id": str(other.public_id)})
    system = create_notification(owner, title="Keep", message="System")
    monkeypatch.setattr("infrastructure.redis.redis_client", lambda: SimpleNamespace(delete=lambda *keys: None))

    finalize_project_deletion(project, storage=FakeStorage())

    assert create_notification(owner, title="Late", message="Project", metadata={"project_id": deleted_id}) is None
    assert set(Notification.objects.values_list("pk", flat=True)) == {keep.pk, system.pk}


@pytest.mark.django_db
def test_project_deletion_preserves_existing_training_jobs(monkeypatch):
    from rest_framework.exceptions import ValidationError

    from apps.catalog.projects.deletion import request_project_deletion
    from apps.training.jobs.models import TrainingJob

    owner = get_user_model().objects.create_user("preserve-training@example.com", "password123")
    project = ModelProject.objects.create(owner=owner, name="Preserve training")
    job = training_job(
        project=project,
        model_flavor="sklearn",
        vcpu=2,
        memory_mb=4096,
        max_runtime_seconds=3600,
        input_contract="legacy",
        status="pending",
    )
    storage = FakeStorage()

    monkeypatch.setattr("apps.catalog.projects.deletion._enqueue", lambda project: None)
    request_project_deletion(project)
    project.refresh_from_db()
    assert project.deletion_state == "deleting"
    with pytest.raises(ValidationError, match="training job history"):
        finalize_project_deletion(project, storage=storage)
    assert TrainingJob.objects.filter(pk=job.pk).exists()
    assert storage.prefixes == []


@pytest.mark.django_db
def test_project_cleanup_retains_tenant_scoped_training_history(monkeypatch):
    from apps.observability.models import LifecycleEvent
    from apps.training.outputs.models import TrainingOutput

    owner = get_user_model().objects.create_user("detached-training@example.com", "password123")
    project = ModelProject.objects.create(
        owner=owner, name="Detach training", deletion_state="deleting", is_active=False
    )
    job = training_job(
        project=project,
        model_flavor="sklearn",
        status="completed",
        storage_layout="tenant",
        vcpu=2,
        memory_mb=4096,
        max_runtime_seconds=3600,
        input_contract="legacy",
        submitted_at=timezone.now(),
    )
    output = TrainingOutput.objects.create(
        job=job, kind="model", relative_path="model.tar.gz", s3_uri="s3://bucket/model"
    )
    event = LifecycleEvent.objects.create(
        project=project, aggregate_type="training_job", aggregate_id=job.public_id, event_type="completed"
    )
    deleted_keys = []
    monkeypatch.setattr(
        "infrastructure.redis.redis_client", lambda: SimpleNamespace(delete=lambda *keys: deleted_keys.extend(keys))
    )
    monkeypatch.setattr("apps.catalog.projects.deletion.invalidate_model_server_cache", lambda *args: None)

    finalize_project_deletion(project, storage=FakeStorage())
    job.refresh_from_db()
    event.refresh_from_db()
    assert job.project_id is None
    assert job.owner_id == owner.pk
    assert TrainingOutput.objects.filter(pk=output.pk).exists()
    assert event.project_id is None
    assert f"training_logs:{job.public_id}" not in deleted_keys


@pytest.mark.django_db
def test_delete_endpoint_marks_the_entire_project_deleting_and_enqueues_cleanup(
    django_capture_on_commit_callbacks, monkeypatch
):
    owner = get_user_model().objects.create_user("delete-owner@example.com", "password123")
    project = ModelProject.objects.create(owner=owner, name="Delete me")
    queued = []
    monkeypatch.setattr(
        "apps.catalog.projects.tasks.execute_project_deletion.delay",
        lambda project_id: queued.append(project_id) or SimpleNamespace(id="cleanup-task"),
    )
    client = APIClient()
    client.force_authenticate(owner)

    with django_capture_on_commit_callbacks(execute=True):
        response = client.delete(f"/api/projects/{project.public_id}/")

    project.refresh_from_db()
    assert response.status_code == 202
    assert project.is_active is False
    assert project.deletion_state == "deleting"
    assert project.deletion_task_id == "cleanup-task"
    assert queued == [str(project.public_id)]


@pytest.mark.django_db
def test_cleanup_manifest_includes_all_project_build_images_and_runtime_names():
    owner = get_user_model().objects.create_user("manifest-owner@example.com", "password123")
    project = ModelProject.objects.create(owner=owner, name="All image history")
    first = ModelVersion.objects.create(project=project, version="1")
    second = ModelVersion.objects.create(project=project, version="2")
    repository = f"image-{project.public_id}"
    old_build = Build.objects.create(
        project=project, version=first, flavor="sklearn", status="ready", image_uri=f"{repository}:v1"
    )
    new_build = Build.objects.create(
        project=project, version=second, flavor="sklearn", status="ready", image_uri=f"{repository}:v2"
    )
    deployment = Deployment.objects.create(version=first, build=old_build, status="stopped")
    Endpoint.objects.create(deployment=deployment, public_url="http://example.test", runtime_name="deploy-old")

    manifest = project_cleanup_manifest(project)

    assert manifest["image_uris"] == sorted(
        [
            f"{repository}:v1",
            f"{repository}:v2",
            f"{repository}:build-{old_build.public_id}",
            f"{repository}:build-{new_build.public_id}",
        ]
    )
    # A stopped deployment is still included: project deletion must clean stale runtimes too.
    assert manifest["container_names"] == ["deploy-old"]
    assert new_build.public_id


@pytest.mark.django_db
def test_finalization_deletes_project_s3_prefix_and_database_rows(monkeypatch):
    monkeypatch.setattr("infrastructure.redis.redis_client", lambda: SimpleNamespace(delete=lambda *keys: None))
    monkeypatch.setattr("apps.catalog.projects.deletion.invalidate_model_server_cache", lambda *args: None)
    owner = get_user_model().objects.create_user("finalize-owner@example.com", "password123")
    project = ModelProject.objects.create(owner=owner, name="Finalize me", deletion_state="deleting", is_active=False)
    version = ModelVersion.objects.create(project=project, version="1")
    build = Build.objects.create(
        project=project,
        version=version,
        flavor="sklearn",
        status="ready",
        image_uri=f"image-{project.public_id}:v1",
    )
    deployment = Deployment.objects.create(version=version, build=build, status="succeeded")
    endpoint = Endpoint.objects.create(
        deployment=deployment,
        public_url="http://example.test",
        runtime_name="deploy-finalize",
    )
    storage = FakeStorage()

    project_id, project_pk = project.public_id, project.pk
    finalize_project_deletion(project, storage=storage)
    assert storage.prefixes == [
        f"users/{owner.tenant_id}/models/{project_id}",
        f"staging/users/{owner.tenant_id}/models/{project_id}/preview/",
    ]
    assert not ModelProject.objects.filter(pk=project_pk).exists()
    assert not Deployment.objects.filter(pk=deployment.pk).exists()
    assert not Endpoint.objects.filter(pk=endpoint.pk).exists()
    assert not ModelVersion.objects.filter(pk=version.pk).exists()

    # Verifies the original name is immediately reusable for new projects.
    recreated = ModelProject.objects.create(owner=owner, name="Finalize me")
    assert recreated.pk != project_pk


def test_local_cleanup_uses_docker_sdk_without_a_model_cleaner_container():
    removed = []

    class Containers:
        def get(self, name):
            return SimpleNamespace(remove=lambda force: removed.append(("container", name, force)))

    class Images:
        def remove(self, image, force, noprune):
            removed.append(("image", image, force, noprune))

    client = SimpleNamespace(containers=Containers(), images=Images())
    backend = DockerProjectCleanupBackend(docker_client=SimpleNamespace(client=client))

    project = SimpleNamespace(public_id="11111111-1111-1111-1111-111111111111")
    image_uri = f"image-{project.public_id}:v1"
    result = backend.run(
        project,
        {"container_names": ["deploy-build-1"], "image_uris": [image_uri]},
    )

    assert result["dispatched"] is False
    assert removed == [
        ("container", "deploy-build-1", True),
        ("image", image_uri, True, False),
    ]


@pytest.mark.django_db
def test_failed_finalization_can_retry_without_affecting_other_project(monkeypatch):
    from apps.catalog.projects.deletion import request_project_deletion
    from apps.catalog.projects.tasks import execute_project_deletion

    owner = get_user_model().objects.create_user("retry-cleanup@example.test", "test-password")
    project = ModelProject.objects.create(owner=owner, name="Remove", deletion_state="deleting", is_active=False)
    other = ModelProject.objects.create(owner=owner, name="Keep")
    cleanup = "apps.catalog.projects.deletion."
    monkeypatch.setattr(cleanup + "run_project_cleanup", lambda project: {"dispatched": False})
    original = finalize_project_deletion

    def fail(project):
        raise RuntimeError("Storage cleanup unavailable")

    monkeypatch.setattr(cleanup + "finalize_project_deletion", fail)
    with pytest.raises(RuntimeError):
        execute_project_deletion(str(project.public_id))
    project.refresh_from_db()
    assert project.deletion_state == "delete_failed"
    monkeypatch.setattr("apps.catalog.projects.tasks.execute_project_deletion.delay", lambda id: SimpleNamespace(id="retry"))
    request_project_deletion(project)
    monkeypatch.setattr(cleanup + "finalize_project_deletion", lambda project: original(project, storage=FakeStorage()))
    monkeypatch.setattr("infrastructure.redis.redis_client", lambda: SimpleNamespace(delete=lambda *keys: None))
    monkeypatch.setattr(cleanup + "invalidate_model_server_cache", lambda *args: None)
    assert execute_project_deletion(str(project.public_id)) == "deleted"
    assert ModelProject.objects.filter(pk=other.pk).exists()
    assert execute_project_deletion(str(project.public_id)) == "deleted"

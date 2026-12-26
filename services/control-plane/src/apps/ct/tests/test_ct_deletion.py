from datetime import timedelta
from unittest.mock import Mock

import pytest
from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework.test import APIClient

from apps.catalog.models import Dataset, DatasetReference, ModelProject
from apps.ct import models as ct
from apps.ctconfig.models import BaselineRun, ConfigRevision
from apps.drift.models import DriftMonitor
from apps.experiments.models import ReplayScenario, ReplaySession
from apps.production.models import PredictionRecord
from apps.registry.models import ModelVersion
from apps.scoring.models import ScoringSession


def _seed_ct_project(owner):
    project = ModelProject.objects.create(owner=owner, name="CT Reset Project")
    version = ModelVersion.objects.create(project=project, version="1")
    candidate = ModelVersion.objects.create(project=project, version="2")
    dataset = Dataset.objects.create(
        project=project,
        version_id=version.public_id,
        state="ready",
        file_name="data.csv",
        size_bytes=128,
        sha256="a" * 64,
    )
    revision = ConfigRevision.objects.create(
        project=project,
        revision=1,
        state="published",
        document={"mode": "replay"},
        checksum="b" * 64,
    )
    DatasetReference.objects.create(dataset=dataset, kind="revision", public_id=revision.public_id)
    BaselineRun.objects.create(
        project=project,
        revision=revision,
        version=version,
        dataset_id=dataset.public_id,
        state="ready",
    )
    policy = ct.MaintenancePolicy.objects.create(
        project=project,
        version=1,
        policy_kind="b4",
        checksum="c" * 64,
        is_active=True,
    )
    budget = ct.LabelBudget.objects.create(
        project=project,
        episode_key="replay-1",
        total_quota=10,
        verify_quota=10,
    )
    snapshot = ct.DatasetSnapshot.objects.create(
        project=project,
        role="reference",
        manifest_uri="s3://bucket/reference.json",
        manifest_checksum="m",
        schema_checksum="s",
    )
    now = timezone.now()
    window = ct.EvidenceWindow.objects.create(
        project=project,
        champion=version,
        policy=policy,
        reference_snapshot=snapshot,
        budget=budget,
        ordinal=1,
        starts_at=now,
        ends_at=now + timedelta(hours=1),
    )
    prediction = PredictionRecord.objects.create(
        project=project,
        model_version=version,
        observed_at=now,
        features={"x": 1},
        prediction="1",
        confidence=90.0,
    )
    sample = ct.EvidenceWindowSample.objects.create(
        window=window,
        prediction=prediction,
        pool="verify",
        randomized_rank=1,
    )
    label_request = ct.LabelRequest.objects.create(
        window=window,
        budget=budget,
        purpose="verify",
        seed=42,
        request_round=1,
        requested_count=1,
        status="fulfilled",
        idempotency_key=f"req-{project.public_id}",
    )
    req_item = ct.LabelRequestItem.objects.create(request=label_request, window_sample=sample)
    ct.Feedback.objects.create(
        prediction=prediction,
        request_item=req_item,
        true_label="1",
        source="human",
        revealed_at=now,
    )
    ct.LabelLedgerEntry.objects.create(
        budget=budget,
        request=label_request,
        item=req_item,
        purpose="verify",
        entry_type="commit",
        units=1,
        idempotency_key=f"ledger-{project.public_id}",
    )
    ct.CTServingPeriod.objects.create(
        policy=policy,
        budget=budget,
        champion=version,
        starts_at=now,
        next_start_at=now + timedelta(hours=1),
    )
    decision = ct.MaintenanceDecision.objects.create(
        window=window,
        policy=policy,
        expected_champion=version,
        action="hold",
        reason_code="test",
    )
    run = ct.MaintenanceRun.objects.create(
        project=project,
        decision=decision,
        expected_champion=version,
        state="held",
    )
    ct.EvaluationGate.objects.create(
        run=run,
        candidate=candidate,
        champion=version,
        gate_snapshot=snapshot,
        status="fail",
    )
    ct.TrainingRecipe.objects.create(
        project=project,
        document={"name": "r1"},
        files={},
        checksum="d" * 64,
    )
    scenario = ReplayScenario.objects.create(project=project, checksum="e" * 64, manifest={})
    session = ReplaySession.objects.create(
        project=project,
        policy=policy,
        policy_version=1,
        config_digest="f" * 64,
        budget=budget,
        episode_key="replay-1",
        bundle_id="bundle-1",
        checksum="1" * 64,
        model="m",
        scenario="s",
        variant="v",
        source_kind="dataset",
        seed=42,
        total_windows=1,
        mode="step",
        state="completed",
        scenario_input=scenario,
    )
    ScoringSession.objects.create(
        project=project,
        version=version,
        scope="replay",
        subject_id=session.public_id,
        revision_id=revision.public_id,
        total=10,
        state="completed",
    )
    ct_monitor = DriftMonitor.objects.create(
        version=version,
        name="CT Monitor",
        reference_uri="s3://bucket/ref.csv",
        ct_managed=True,
    )
    user_monitor = DriftMonitor.objects.create(
        version=version,
        name="User Monitor",
        reference_uri="s3://bucket/ref.csv",
        ct_managed=False,
    )
    return {
        "project": project,
        "version": version,
        "dataset": dataset,
        "prediction": prediction,
        "run": run,
        "ct_monitor": ct_monitor,
        "user_monitor": user_monitor,
    }


@pytest.mark.django_db
def test_reset_ct_deletes_config_and_lineage_and_unblocks_version_deletion(monkeypatch, settings):
    settings.CT_ENABLED = True
    owner = get_user_model().objects.create_user("ct-reset@example.com", "password123")
    seeded = _seed_ct_project(owner)
    project = seeded["project"]
    version = seeded["version"]
    dataset = seeded["dataset"]
    prediction = seeded["prediction"]

    storage = Mock(bucket="bucket")
    monkeypatch.setattr("apps.ct.deletion.S3Storage", lambda: storage)

    client = APIClient()
    client.force_authenticate(owner)

    # Before reset, deleting the model version is blocked by CT lineage.
    blocked = client.delete(f"/api/model-versions/{version.public_id}/")
    assert blocked.status_code == 409

    # Reset CT.
    response = client.delete(f"/api/projects/{project.public_id}/ct/")
    assert response.status_code == 200
    assert response.data == {"deleted": True}

    # CT & ctconfig & replay & scoring & dataset locks & ct_managed monitor are gone.
    assert not ConfigRevision.objects.filter(project=project).exists()
    assert not BaselineRun.objects.filter(project=project).exists()
    assert not ct.MaintenancePolicy.objects.filter(project=project).exists()
    assert not ct.EvidenceWindow.objects.filter(project=project).exists()
    assert not ct.MaintenanceRun.objects.filter(project=project).exists()
    assert not ct.EvaluationGate.objects.filter(run__project=project).exists()
    assert not ct.Feedback.objects.filter(prediction__project=project).exists()
    assert not ct.TrainingRecipe.objects.filter(project=project).exists()
    assert not ReplaySession.objects.filter(project=project).exists()
    assert not ReplayScenario.objects.filter(project=project).exists()
    assert not ScoringSession.objects.filter(project=project).exists()
    assert not DatasetReference.objects.filter(dataset__project=project).exists()
    assert not DriftMonitor.objects.filter(pk=seeded["ct_monitor"].pk).exists()

    # Preserved resources remain intact.
    assert ModelProject.objects.filter(pk=project.pk).exists()
    assert ModelVersion.objects.filter(pk=version.pk).exists()
    assert Dataset.objects.filter(pk=dataset.pk).exists()
    assert PredictionRecord.objects.filter(pk=prediction.pk).exists()
    assert DriftMonitor.objects.filter(pk=seeded["user_monitor"].pk).exists()

    # S3 CT prefix cleaned up.
    assert any(
        call.args[0].endswith(f"/models/{project.public_id}/ct/")
        for call in storage.delete_prefix.call_args_list
    )

    # ModelVersion deletion is now unblocked (passes _check_ct_references).
    monkeypatch.setattr("apps.registry.versions.tasks.cleanup_model_version.apply_async", Mock())
    unblocked = client.delete(f"/api/model-versions/{version.public_id}/")
    assert unblocked.status_code in (200, 202, 204)


@pytest.mark.django_db
def test_reset_ct_blocks_when_maintenance_run_is_active(monkeypatch, settings):
    settings.CT_ENABLED = True
    owner = get_user_model().objects.create_user("ct-active@example.com", "password123")
    seeded = _seed_ct_project(owner)
    seeded["run"].state = "running"
    seeded["run"].save(update_fields=["state"])

    storage = Mock(bucket="bucket")
    monkeypatch.setattr("apps.ct.deletion.S3Storage", lambda: storage)

    client = APIClient()
    client.force_authenticate(owner)
    response = client.delete(f"/api/projects/{seeded['project'].public_id}/ct/")

    assert response.status_code == 409
    assert ct.MaintenanceRun.objects.filter(pk=seeded["run"].pk).exists()
    storage.delete_prefix.assert_not_called()


@pytest.mark.django_db
def test_reset_ct_requires_project_owner(settings):
    settings.CT_ENABLED = True
    owner = get_user_model().objects.create_user("ct-owner@example.com", "password123")
    other = get_user_model().objects.create_user("ct-other@example.com", "password123")
    seeded = _seed_ct_project(owner)

    client = APIClient()
    client.force_authenticate(other)
    response = client.delete(f"/api/projects/{seeded['project'].public_id}/ct/")

    assert response.status_code == 404
    assert ct.MaintenancePolicy.objects.filter(project=seeded["project"]).exists()

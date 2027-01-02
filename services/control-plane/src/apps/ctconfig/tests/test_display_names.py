from __future__ import annotations

import uuid

import pytest
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.test import override_settings
from rest_framework.test import APIClient

from apps.catalog.models import ModelProject
from apps.ct import recipes
from apps.ct.models import TrainingRecipe
from apps.ctconfig.models import BaselineRun, ConfigRevision
from apps.experiments.models import ReplayPlan, ReplayPlanAssignment
from apps.registry.models import ModelVersion
from common.display_names import default_display_name

User = get_user_model()


def _grant_self_service(user):
    perms = Permission.objects.filter(
        codename__in=("use_self_service", "run_scoring", "add_dataset")
    )
    user.user_permissions.add(*perms)
    plan, _ = ReplayPlan.objects.get_or_create(
        name="test_dn_plan",
        defaults={"replay_enabled": True, "live_ct_enabled": True, "candidate_enabled": True},
    )
    ReplayPlanAssignment.objects.update_or_create(account=user, defaults={"plan": plan})


@pytest.mark.django_db
@override_settings(
    CT_ENABLED=True,
    CT_SELF_SERVICE_ENABLED=True,
    SCORING_ENABLED=True,
    CT_CANDIDATE_ENABLED=True,
    TRAINING_BACKEND="docker",
    BUILD_BACKEND="docker",
    DEPLOYMENT_BACKEND="docker",
    CT_GATE_BACKEND="docker",
)
def test_recipe_revision_and_baseline_display_names(monkeypatch):
    owner = User.objects.create_user(email="ctcfg_dn_owner@example.com", password="pw")
    other = User.objects.create_user(email="ctcfg_dn_other@example.com", password="pw")
    _grant_self_service(owner)
    _grant_self_service(other)

    client = APIClient()
    client.force_authenticate(user=owner)
    other_client = APIClient()
    other_client.force_authenticate(user=other)

    project = ModelProject.objects.create(owner=owner, name="CT Config DN")
    version = ModelVersion.objects.create(project=project, version="1", flavor="sklearn")

    # 1. TrainingRecipe: freeze builtin -> backfill from document.title, rename, re-freeze preserves renamed name (DN-22)
    recipe = TrainingRecipe.objects.create(
        project=project,
        display_name="BAF Retraining Recipe",
        document={"kind": "training.recipe", "title": "Original Title", "workspace": {"snapshot_id": None}},
        files={},
        checksum="a" * 64,
    )
    list_resp = client.get(f"/api/projects/{project.public_id}/ct/configurations/recipes/")
    assert list_resp.status_code == 200, list_resp.data
    assert list_resp.data["recipes"][0]["display_name"] == "BAF Retraining Recipe"
    assert list_resp.data["recipes"][0]["is_default_name"] is False

    # Rename recipe without touching document or checksum
    rename_resp = client.patch(
        f"/api/projects/{project.public_id}/ct/configurations/recipes/{recipe.public_id}/metadata/",
        {"display_name": "  Công thức Huấn luyện v2  "},
        format="json",
    )
    assert rename_resp.status_code == 200, rename_resp.data
    assert rename_resp.data["display_name"] == "Công thức Huấn luyện v2"
    assert rename_resp.data["is_default_name"] is False
    assert rename_resp.data["checksum"] == "a" * 64
    assert rename_resp.data["document"]["title"] == "Original Title"

    # DN-22: deduplicating get_or_create by (project, checksum) preserves renamed display_name
    monkeypatch.setattr("apps.ct.recipes.workspace_files", lambda proj, doc: {"train.py": b"print(1)"})
    monkeypatch.setattr("apps.ct.recipes.store", lambda storage, prefix, name, raw: {"uri": f"s3://b/{name}", "sha256": "0" * 64})
    monkeypatch.setattr("apps.ct.recipes.validator.checksum", lambda payload: "a" * 64)
    deduped = recipes.freeze(project, {"kind": "training.recipe", "title": "Original Title", "workspace": {"snapshot_id": "snap"}})
    assert deduped.pk == recipe.pk
    assert deduped.display_name == "Công thức Huấn luyện v2"

    # Search recipe by display_name and reset to default
    search_rec = client.get(
        f"/api/projects/{project.public_id}/ct/configurations/recipes/",
        {"search": "Huấn luyện v2"},
    )
    assert [r["id"] for r in search_rec.data["recipes"]] == [str(recipe.public_id)]

    reset_rec = client.patch(
        f"/api/projects/{project.public_id}/ct/configurations/recipes/{recipe.public_id}/metadata/",
        {"display_name": None},
        format="json",
    )
    assert reset_rec.status_code == 200
    assert reset_rec.data["display_name"] == default_display_name(recipe.public_id, "recipe")
    assert reset_rec.data["is_default_name"] is True

    # 2. ConfigRevision: rename in published state without touching version, checksum, published_at, or document (DN-23)
    rev = ConfigRevision.objects.create(
        project=project,
        revision=1,
        version=3,
        state="published",
        display_name="Initial Policy",
        document={"kind": "ct.policy", "title": "Initial Policy", "mode": "live", "bindings": {"champion_version_id": str(version.public_id), "dataset_id": None, "recipe_id": None}},
        checksum="b" * 64,
    )
    rev_patch = client.patch(
        f"/api/projects/{project.public_id}/ct/configurations/{rev.public_id}/metadata/",
        {"display_name": "Chính sách B4 Production"},
        format="json",
    )
    assert rev_patch.status_code == 200, rev_patch.data
    assert rev_patch.data["display_name"] == "Chính sách B4 Production"
    assert rev_patch.data["is_default_name"] is False
    assert rev_patch.data["version"] == 3
    assert rev_patch.data["state"] == "published"
    assert rev_patch.data["checksum"] == "b" * 64
    assert rev_patch.data["document"]["title"] == "Initial Policy"

    # Blank rejected with 400
    assert (
        client.patch(
            f"/api/projects/{project.public_id}/ct/configurations/{rev.public_id}/metadata/",
            {"display_name": "   "},
            format="json",
        ).status_code
        == 400
    )

    # Search revisions by display_name
    rev_list = client.get(
        f"/api/projects/{project.public_id}/ct/configurations/",
        {"search": "B4 Production", "ordering": "display_name"},
    )
    assert rev_list.status_code == 200
    assert [r["id"] for r in rev_list.data["items"]] == [str(rev.public_id)]

    # 3. BaselineRun: rename while ready without touching result/inputs
    baseline_run = BaselineRun.objects.create(
        project=project,
        revision=rev,
        version=version,
        dataset_id=uuid.uuid4(),
        state="ready",
        result={"atc_threshold": 0.42},
    )
    bl_patch = client.patch(
        f"/api/projects/{project.public_id}/ct/configurations/{rev.public_id}/baseline/{baseline_run.public_id}/metadata/",
        {"display_name": "Champion v1 Baseline"},
        format="json",
    )
    assert bl_patch.status_code == 200, bl_patch.data
    assert bl_patch.data["display_name"] == "Champion v1 Baseline"
    assert bl_patch.data["is_default_name"] is False
    baseline_run.refresh_from_db()
    assert baseline_run.result == {"atc_threshold": 0.42}

    # Tenant isolation -> 404
    assert (
        other_client.patch(
            f"/api/projects/{project.public_id}/ct/configurations/{rev.public_id}/metadata/",
            {"display_name": "Hijack"},
            format="json",
        ).status_code
        == 404
    )

    # Deleting project -> 409
    project.deletion_state = "deleting"
    project.save(update_fields=["deletion_state"])
    assert (
        client.patch(
            f"/api/projects/{project.public_id}/ct/configurations/{rev.public_id}/metadata/",
            {"display_name": "After Delete"},
            format="json",
        ).status_code
        == 409
    )

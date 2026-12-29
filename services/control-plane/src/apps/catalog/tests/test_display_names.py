from __future__ import annotations

import uuid

import pytest
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from rest_framework.test import APIClient

from apps.catalog.datasets import service
from apps.catalog.models import Dataset, ModelProject
from common.display_names import default_display_name

User = get_user_model()


@pytest.mark.django_db
def test_dataset_display_name_lifecycle_and_concurrency():
    owner = User.objects.create_user(email="ds_dn_owner@example.com", password="pw")
    other = User.objects.create_user(email="ds_dn_other@example.com", password="pw")
    perm = Permission.objects.get(codename="add_dataset")
    owner.user_permissions.add(perm)
    other.user_permissions.add(perm)

    client = APIClient()
    client.force_authenticate(user=owner)
    other_client = APIClient()
    other_client.force_authenticate(user=other)

    project = ModelProject.objects.create(owner=owner, name="Dataset DN")
    dataset = Dataset.objects.create(
        project=project,
        version_id=uuid.uuid4(),
        state="ready",
        file_name="baf_variant_iii.csv",
        size_bytes=1024,
        sha256="c" * 64,
        verified=True,
        document={"title": "BAF Variant III"},
        snapshot_digest="d" * 64,
    )

    # Default name before custom rename
    detail = client.get(f"/api/projects/{project.public_id}/datasets/{dataset.public_id}/")
    assert detail.status_code == 200
    assert detail.data["display_name"] == default_display_name(dataset.public_id, "dataset")
    assert detail.data["is_default_name"] is True
    assert detail.data["file_name"] == "baf_variant_iii.csv"

    # Rename dataset preserves file_name, version, snapshot_digest
    rename_resp = client.patch(
        f"/api/projects/{project.public_id}/datasets/{dataset.public_id}/metadata/",
        {"display_name": "  Tập dữ liệu BAF Quý 4  "},
        format="json",
    )
    assert rename_resp.status_code == 200, rename_resp.data
    assert rename_resp.data["display_name"] == "Tập dữ liệu BAF Quý 4"
    assert rename_resp.data["is_default_name"] is False
    assert rename_resp.data["file_name"] == "baf_variant_iii.csv"
    assert rename_resp.data["version"] == 1
    assert rename_resp.data["snapshot_digest"] == "d" * 64

    # Search by display_name and ordering
    search = client.get(
        f"/api/projects/{project.public_id}/datasets/",
        {"search": "BAF Quý 4", "ordering": "display_name"},
    )
    assert search.status_code == 200
    assert [row["id"] for row in search.data["items"]] == [dataset.public_id]

    # DN-26: stale in-memory dataset object failing in worker does NOT overwrite display_name
    stale = Dataset.objects.get(pk=dataset.pk)
    stale.display_name = ""  # simulate stale instance loaded before rename
    service.fail(stale, "invalid_csv", "Bad row")
    dataset.refresh_from_db()
    assert dataset.state == "failed"
    assert dataset.display_name == "Tập dữ liệu BAF Quý 4"

    # Reset to default
    reset_resp = client.patch(
        f"/api/projects/{project.public_id}/datasets/{dataset.public_id}/metadata/",
        {"display_name": None},
        format="json",
    )
    assert reset_resp.status_code == 200
    assert reset_resp.data["display_name"] == default_display_name(dataset.public_id, "dataset")
    assert reset_resp.data["is_default_name"] is True

    # Sealed snapshot -> 409 read-only
    sealed = Dataset.objects.create(
        project=project,
        version_id=uuid.uuid4(),
        state="ready",
        file_name="sealed.csv",
        size_bytes=512,
        sha256="e" * 64,
        verified=True,
        provenance={"type": "sealed_snapshot"},
    )
    assert (
        client.patch(
            f"/api/projects/{project.public_id}/datasets/{sealed.public_id}/metadata/",
            {"display_name": "Should Fail"},
            format="json",
        ).status_code
        == 409
    )

    # Deleting dataset -> 409
    dataset.state = "deleting"
    dataset.save(update_fields=["state"])
    assert (
        client.patch(
            f"/api/projects/{project.public_id}/datasets/{dataset.public_id}/metadata/",
            {"display_name": "While Deleting"},
            format="json",
        ).status_code
        == 409
    )

    # Cross-tenant -> 404
    assert (
        other_client.patch(
            f"/api/projects/{project.public_id}/datasets/{dataset.public_id}/metadata/",
            {"display_name": "Hijack"},
            format="json",
        ).status_code
        == 404
    )

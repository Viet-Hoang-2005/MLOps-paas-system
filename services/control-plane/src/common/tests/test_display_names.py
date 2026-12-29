"""Unit tests for shared Display Name helpers, serializers, and ORM expressions."""

from __future__ import annotations

import uuid
from types import SimpleNamespace

import pytest
from django.contrib.auth import get_user_model
from rest_framework import serializers

from apps.catalog.models import ModelProject
from common.display_names import (
    DISPLAY_NAME_MAX_LENGTH,
    RESOURCE_NAME_PREFIXES,
    DisplayNameField,
    DisplayNameMetadataSerializer,
    DisplayNameSerializerMixin,
    default_display_name,
    effective_display_name,
    filter_by_display_name_or_id,
    is_default_display_name,
    normalize_display_name,
    order_by_display_name,
)


class _DummySerializer(DisplayNameSerializerMixin, serializers.Serializer):
    display_name_prefix = "training"
    id = serializers.UUIDField(source="public_id", read_only=True)
    display_name = DisplayNameField(allow_empty_as_default=True)


def test_normalize_display_name_accepts_unicode_vietnamese_and_trims():
    assert normalize_display_name("  Mô hình BAF-MLP (Đợt 1)  ") == "Mô hình BAF-MLP (Đợt 1)"
    assert normalize_display_name("<b>Unsafe HTML</b>") == "<b>Unsafe HTML</b>"


def test_normalize_display_name_length_boundary():
    exact = "a" * DISPLAY_NAME_MAX_LENGTH
    assert normalize_display_name(f"  {exact}  ") == exact

    with pytest.raises(serializers.ValidationError):
        normalize_display_name("a" * (DISPLAY_NAME_MAX_LENGTH + 1))


@pytest.mark.parametrize(
    "bad_value",
    [
        "line1\nline2",
        "line1\rline2",
        "tab\there",
        "null\x00byte",
        "del\x7fchar",
        12345,
        ["list"],
    ],
)
def test_normalize_display_name_rejects_control_chars_and_non_strings(bad_value):
    with pytest.raises(serializers.ValidationError):
        normalize_display_name(bad_value)


def test_normalize_display_name_blank_and_none_rules():
    assert normalize_display_name(None) == ""
    assert normalize_display_name("", allow_empty_as_default=True) == ""
    assert normalize_display_name("   ", allow_empty_as_default=True) == ""

    with pytest.raises(serializers.ValidationError):
        normalize_display_name("", allow_empty_as_default=False)
    with pytest.raises(serializers.ValidationError):
        normalize_display_name("   ", allow_empty_as_default=False)


def test_effective_and_default_display_name():
    uid = uuid.UUID("b1c932ae-8635-4d87-a93f-7b840ebf424e")
    assert default_display_name(uid, "training") == "training-b1c932ae"
    assert effective_display_name("", uid, "training") == "training-b1c932ae"
    assert is_default_display_name("") is True
    assert is_default_display_name(None) is True

    # Custom name matching the generated pattern is still NOT a default name.
    assert effective_display_name("training-b1c932ae", uid, "training") == "training-b1c932ae"
    assert is_default_display_name("training-b1c932ae") is False


def test_resource_prefixes_cover_all_14_resources():
    assert len(RESOURCE_NAME_PREFIXES) == 14
    assert RESOURCE_NAME_PREFIXES["training_workspace"] == "workspace"
    assert RESOURCE_NAME_PREFIXES["training_job"] == "training"
    assert RESOURCE_NAME_PREFIXES["replay_matrix"] == "matrix"


def test_serializer_mixin_and_metadata_serializer():
    uid = uuid.UUID("a12bc345-8635-4d87-a93f-7b840ebf424e")
    default_obj = SimpleNamespace(public_id=uid, display_name="")
    custom_obj = SimpleNamespace(public_id=uid, display_name="BAF-MLP GPU")

    assert _DummySerializer(default_obj).data == {
        "id": str(uid),
        "display_name": "training-a12bc345",
        "is_default_name": True,
    }
    assert _DummySerializer(custom_obj).data == {
        "id": str(uid),
        "display_name": "BAF-MLP GPU",
        "is_default_name": False,
    }

    reset_ser = DisplayNameMetadataSerializer(data={"display_name": None})
    assert reset_ser.is_valid(), reset_ser.errors
    assert reset_ser.validated_data["display_name"] == ""

    blank_ser = DisplayNameMetadataSerializer(data={"display_name": "   "})
    assert not blank_ser.is_valid()

    rename_ser = DisplayNameMetadataSerializer(data={"display_name": "  Mô hình mới  "})
    assert rename_ser.is_valid(), rename_ser.errors
    assert rename_ser.validated_data["display_name"] == "Mô hình mới"


@pytest.mark.django_db
def test_orm_filter_and_order_on_effective_name_and_uuid():
    User = get_user_model()
    owner = User.objects.create_user(email="dn-test@example.com", password="Password123!")
    # Use ModelProject.description as a stand-in string field to test ORM expressions
    # without needing a model migration in Wave 1.
    id_a = uuid.UUID("11111111-2222-4333-8444-555555555555")
    id_b = uuid.UUID("22222222-2222-4333-8444-555555555555")
    id_c = uuid.UUID("33333333-2222-4333-8444-555555555555")

    p1 = ModelProject.objects.create(owner=owner, name="p1", description="Beta Model")
    p2 = ModelProject.objects.create(owner=owner, name="p2", description="Beta Model")
    p3 = ModelProject.objects.create(owner=owner, name="p3", description="")
    ModelProject.objects.filter(pk=p1.pk).update(public_id=id_b)
    ModelProject.objects.filter(pk=p2.pk).update(public_id=id_a)
    ModelProject.objects.filter(pk=p3.pk).update(public_id=id_c)

    qs = ModelProject.objects.filter(owner=owner)

    # Search by duplicate custom name returns both rows.
    by_custom = filter_by_display_name_or_id(qs, "beta", "training", display_name_field="description")
    assert set(by_custom.values_list("public_id", flat=True)) == {id_a, id_b}

    # Search by generated default name matches the unnamed row.
    by_default = filter_by_display_name_or_id(
        qs, "training-33333333", "training", display_name_field="description"
    )
    assert list(by_default.values_list("public_id", flat=True)) == [id_c]

    # Search by UUID prefix (both hyphenless and hyphenated).
    by_prefix = filter_by_display_name_or_id(qs, "11111111", "training", display_name_field="description")
    assert list(by_prefix.values_list("public_id", flat=True)) == [id_a]

    by_full = filter_by_display_name_or_id(
        qs, "22222222-2222-4333", "training", display_name_field="description"
    )
    assert list(by_full.values_list("public_id", flat=True)) == [id_b]

    # Stable ordering: duplicate names tie-break by public_id ascending.
    ordered = list(
        order_by_display_name(qs, "training", display_name_field="description").values_list(
            "public_id", flat=True
        )
    )
    assert ordered == [id_a, id_b, id_c]

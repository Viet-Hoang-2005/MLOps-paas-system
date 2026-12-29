"""Shared display name normalization, serialization, and ORM query helpers."""

from __future__ import annotations

import re
import uuid
from typing import Any

from django.db.models import Case, CharField, F, Q, QuerySet, Value, When
from django.db.models.functions import Cast, Concat, Lower, Replace, Substr
from rest_framework import serializers

DISPLAY_NAME_MAX_LENGTH = 128

# ASCII control characters (0x00-0x1F, including \t, \r, \n) and DEL (0x7F).
_CONTROL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f]")
_HEX_RE = re.compile(r"^[0-9a-f]+$")

RESOURCE_NAME_PREFIXES: dict[str, str] = {
    "training_workspace": "workspace",
    "training_job": "training",
    "build": "build",
    "deployment": "deploy",
    "drift_monitor": "monitor",
    "drift_run": "drift",
    "training_recipe": "recipe",
    "config_revision": "config",
    "dataset": "dataset",
    "baseline_run": "baseline",
    "maintenance_run": "maintenance",
    "replay_scenario": "scenario",
    "replay_session": "replay",
    "replay_matrix": "matrix",
}


def normalize_display_name(
    value: Any,
    *,
    allow_empty_as_default: bool = False,
) -> str:
    """Validate and normalize a resource display name.

    - ``None`` maps to ``""`` (reset to default on PATCH, or use default on POST).
    - Control characters and line breaks are rejected before trimming.
    - Outer whitespace is trimmed; inner whitespace and Unicode characters are preserved.
    - Empty/whitespace-only strings return ``""`` when ``allow_empty_as_default=True``
      (create flows), and raise ``ValidationError`` on rename flows.
    """
    if value is None:
        return ""
    if not isinstance(value, str):
        raise serializers.ValidationError("Display name must be a string.")
    if _CONTROL_CHAR_RE.search(value):
        raise serializers.ValidationError(
            "Display name cannot contain control characters or line breaks."
        )
    cleaned = value.strip()
    if not cleaned:
        if allow_empty_as_default:
            return ""
        raise serializers.ValidationError(
            "Display name cannot be blank. Send null to restore the default name."
        )
    if len(cleaned) > DISPLAY_NAME_MAX_LENGTH:
        raise serializers.ValidationError(
            f"Display name must be at most {DISPLAY_NAME_MAX_LENGTH} characters."
        )
    return cleaned


def coerce_initial_display_name(value: Any) -> str:
    """Safely derive an initial display_name (<= 128 chars) from a legacy or document title."""
    if not isinstance(value, str):
        return ""
    cleaned = _CONTROL_CHAR_RE.sub(" ", value).strip()
    if not cleaned:
        return ""
    return cleaned[:DISPLAY_NAME_MAX_LENGTH].strip()


def default_display_name(public_id: uuid.UUID | str, prefix: str) -> str:
    """Build the deterministic fallback display name ``<prefix>-<8 hex chars>``."""
    raw = public_id.hex if isinstance(public_id, uuid.UUID) else str(public_id).replace("-", "")
    return f"{prefix}-{raw[:8].lower()}"


def effective_display_name(
    display_name: str | None,
    public_id: uuid.UUID | str,
    prefix: str,
) -> str:
    """Return the custom display name if stored, otherwise the deterministic default."""
    if display_name:
        return display_name
    return default_display_name(public_id, prefix)


def is_default_display_name(display_name: str | None) -> bool:
    """Report whether the resource is using its generated default name.

    Derived strictly from stored data so a user-entered name matching the default
    pattern still reports ``False``.
    """
    return not bool(display_name)


class DisplayNameField(serializers.Field):
    """DRF field that enforces display name rules without stripping control chars early."""

    def __init__(self, *, allow_empty_as_default: bool = False, **kwargs: Any) -> None:
        self.allow_empty_as_default = allow_empty_as_default
        kwargs.setdefault("allow_null", True)
        kwargs.setdefault("required", False)
        super().__init__(**kwargs)

    def run_validation(self, data: Any = serializers.empty) -> Any:
        if data is None:
            return ""
        return super().run_validation(data)

    def to_internal_value(self, data: Any) -> str:
        return normalize_display_name(
            data,
            allow_empty_as_default=self.allow_empty_as_default,
        )

    def to_representation(self, value: Any) -> str:
        return "" if value is None else str(value)


class DisplayNameMetadataSerializer(serializers.Serializer):
    """Shared input serializer for ``PATCH .../{id}/metadata/`` rename endpoints."""

    display_name = DisplayNameField(allow_empty_as_default=False, required=True)


class DisplayNameSerializerMixin:
    """Mixin that exposes effective ``display_name`` and ``is_default_name`` on read.

    Subclasses set ``display_name_prefix = "<prefix>"`` (e.g. ``"training"``).
    """

    display_name_prefix: str = ""
    display_name_attr: str = "display_name"
    public_id_attr: str = "public_id"

    def to_representation(self, instance: Any) -> dict[str, Any]:
        data = super().to_representation(instance)  # type: ignore[misc]
        if not self.display_name_prefix:
            return data
        stored = getattr(instance, self.display_name_attr, "") or ""
        public_id = getattr(instance, self.public_id_attr, None)
        if public_id is not None:
            data["display_name"] = effective_display_name(
                stored,
                public_id,
                self.display_name_prefix,
            )
            data["is_default_name"] = is_default_display_name(stored)
        return data


def effective_name_expression(
    prefix: str,
    *,
    display_name_field: str = "display_name",
    public_id_field: str = "public_id",
) -> Case:
    """SQL expression for effective display name, compatible with PostgreSQL and SQLite."""
    # First 8 characters of UUID text are always the first 8 hex digits in both
    # PostgreSQL (hyphenated) and SQLite (32-char hex without hyphens).
    short_hex = Lower(Substr(Cast(public_id_field, output_field=CharField()), 1, 8))
    return Case(
        When(
            ~Q(**{display_name_field: ""}) & Q(**{f"{display_name_field}__isnull": False}),
            then=F(display_name_field),
        ),
        default=Concat(Value(f"{prefix}-"), short_hex, output_field=CharField()),
        output_field=CharField(),
    )


def filter_by_display_name_or_id(
    queryset: QuerySet,
    query: str | None,
    prefix: str,
    *,
    display_name_field: str = "display_name",
    public_id_field: str = "public_id",
) -> QuerySet:
    """Filter a queryset by effective display name, full UUID, or UUID prefix."""
    term = (query or "").strip()
    if not term:
        return queryset

    annotated = queryset.annotate(
        _effective_display_name=effective_name_expression(
            prefix,
            display_name_field=display_name_field,
            public_id_field=public_id_field,
        ),
        _public_id_text=Cast(public_id_field, output_field=CharField()),
        _public_id_hex=Replace(
            Cast(public_id_field, output_field=CharField()),
            Value("-"),
            Value(""),
            output_field=CharField(),
        ),
    )

    condition = Q(_effective_display_name__icontains=term) | Q(_public_id_text__istartswith=term)
    hex_term = term.replace("-", "").lower()
    if hex_term and _HEX_RE.match(hex_term):
        condition |= Q(_public_id_hex__istartswith=hex_term)
    return annotated.filter(condition)


def order_by_display_name(
    queryset: QuerySet,
    prefix: str,
    *,
    descending: bool = False,
    display_name_field: str = "display_name",
    public_id_field: str = "public_id",
) -> QuerySet:
    """Order by effective display name (case-insensitive) with stable UUID tie-breaker."""
    expr = effective_name_expression(
        prefix,
        display_name_field=display_name_field,
        public_id_field=public_id_field,
    )
    order_key = "-_effective_display_name_lower" if descending else "_effective_display_name_lower"
    return queryset.annotate(
        _effective_display_name_lower=Lower(expr),
    ).order_by(order_key, public_id_field)

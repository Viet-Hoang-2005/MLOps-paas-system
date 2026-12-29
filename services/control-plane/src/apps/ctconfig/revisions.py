"""Project-scoped revision writes. Callers serialize writes with the Project lock."""

from datetime import UTC

from django.conf import settings
from django.db.models import Max
from django.utils import timezone

from apps.ct.bootstrap import active_champion
from common.contracts import validator
from common.display_names import (
    coerce_initial_display_name,
    effective_display_name,
    is_default_display_name,
)

from .models import ConfigRevision


class RevisionError(Exception):
    def __init__(self, code, message, status=409):
        self.code, self.message, self.status = code, message, status
        super().__init__(message)


def enabled(project):
    return (
        settings.CT_ENABLED and settings.CT_SELF_SERVICE_ENABLED
        and project.is_active and project.deletion_state == "active"
        and project.owner.is_active and project.owner.has_perm("ctconfig.use_self_service")
    )


def current(project):
    return project.config_revisions.filter(state="published").first()


def draft(project, document, parent=None):
    last = project.config_revisions.aggregate(value=Max("revision"))["value"] or 0
    initial_name = coerce_initial_display_name(document.get("title") if isinstance(document, dict) else "")
    return ConfigRevision.objects.create(
        project=project,
        revision=last + 1,
        parent=parent,
        document=document,
        display_name=initial_name,
    )


def update(row, expected_version, document):
    if not validator.editable(row.state):
        raise RevisionError("revision_immutable", "Create a draft from this revision to edit it.")
    if row.version != expected_version:
        raise RevisionError("version_conflict", "Reload the revision before editing it.")
    row.document = document
    row.state = "draft"
    row.version += 1
    row.save(update_fields=["document", "state", "version", "updated_at"])
    return row


def check_publish(row, expected_version):
    if row.version != expected_version:
        raise RevisionError("version_conflict", "Reload the revision before publishing it.")
    if not validator.editable(row.state):
        raise RevisionError("revision_immutable", "This revision has already been published.")


def publish(row):
    row.project.config_revisions.filter(state="published").update(state="superseded", updated_at=timezone.now())
    row.state = "published"
    row.version += 1
    row.checksum = validator.checksum(row.document)
    row.published_at = timezone.now()
    row.save(update_fields=["state", "version", "checksum", "published_at", "updated_at"])
    return row


def baseline_state(row, champion):
    bindings = row.document["bindings"]
    if validator.editable(row.state):
        return "not_started"
    if not champion or str(champion.public_id) != bindings["champion_version_id"]:
        return "stale"
    job = next((job for job in row.baselines.all() if job.version_id == champion.pk), None)
    if job and (job.invalidated_at or job.inputs.get("deployment_pk") != row.project.active_deployment_id):
        return "stale"
    return job.state if job else "not_started"


def render(row, champion):
    def timestamp(value):
        return value.astimezone(UTC).isoformat().replace("+00:00", "Z") if value else None

    return {
        "id": str(row.public_id), "project_id": str(row.project.public_id),
        "display_name": effective_display_name(row.display_name, row.public_id, "config"),
        "is_default_name": is_default_display_name(row.display_name),
        "revision": row.revision,
        "version": row.version, "state": row.state, "parent_revision_id": str(row.parent.public_id) if row.parent else None,
        "checksum": row.checksum or None, "baseline": baseline_state(row, champion),
        "immutable": not validator.editable(row.state), "document": row.document,
        "created_at": timestamp(row.created_at), "updated_at": timestamp(row.updated_at),
        "published_at": timestamp(row.published_at),
    }


def render_current(project):
    row = current(project)
    return render(row, active_champion(project)) if row else None


def portable(document):
    return {**document, "bindings": dict.fromkeys(document["bindings"])}


def changes(before, after, path=""):
    for key in sorted(before.keys() | after.keys()):
        pointer = f"{path}/{key.replace('~', '~0').replace('/', '~1')}"
        old, new = before.get(key), after.get(key)
        if key not in before:
            yield {"path": pointer, "op": "add", "before": None, "after": new}
        elif key not in after:
            yield {"path": pointer, "op": "remove", "before": old, "after": None}
        elif isinstance(old, dict) and isinstance(new, dict):
            yield from changes(old, new, pointer)
        elif old != new:
            yield {"path": pointer, "op": "replace", "before": old, "after": new}

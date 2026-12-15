from copy import deepcopy

import pytest

from apps.catalog.models import ModelProject
from apps.ctconfig import revisions
from apps.ctconfig.template import B4
from common.contracts import validator


@pytest.fixture
def project(django_user_model):
    owner = django_user_model.objects.create_user("revision@example.com", "password")
    return ModelProject.objects.create(owner=owner, name="Revision test")


@pytest.mark.django_db
def test_publish_replaces_project_head_and_preserves_the_old_document(project):
    document = deepcopy(B4["document"])
    assert validator.validate(document).valid
    original = revisions.draft(project, document)
    revisions.check_publish(original, 1)
    revisions.publish(original)
    with pytest.raises(revisions.RevisionError, match="Reload") as stale:
        revisions.check_publish(original, 1)
    assert stale.value.code == "version_conflict"
    with pytest.raises(revisions.RevisionError) as immutable:
        revisions.update(original, 2, {**document, "seed": 5})
    assert immutable.value.code == "revision_immutable"

    next_document = {**document, "seed": 5}
    child = revisions.draft(project, next_document, original)
    revisions.check_publish(child, 1)
    revisions.publish(child)
    original.refresh_from_db()
    assert original.state == "superseded"
    assert original.document == document
    assert original.checksum == validator.checksum(document)
    assert revisions.current(project) == child
    assert validator.validate_dto("ConfigRevision", revisions.render(child, None)).valid
    assert list(revisions.changes(original.document, child.document)) == [
        {"path": "/seed", "op": "replace", "before": document["seed"], "after": 5},
    ]

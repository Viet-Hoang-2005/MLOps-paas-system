"""Prediction inserts must not block CT's Project/Version locks (PostgreSQL only).

The consumer inserts ``production_predictionrecord`` rows, and the foreign keys take FOR KEY SHARE on the
Project and Version rows until its transaction ends. CT reconcile, registration and sealing used
``FOR UPDATE`` on the same rows, which conflicts with KEY SHARE and deadlocked under a 1 rps probe.
Run with ``--ds=config.settings.integration_postgres``.
"""

import threading
import uuid
from datetime import timedelta

import pytest
from django.contrib.auth import get_user_model
from django.db import OperationalError, connection, transaction
from django.utils import timezone

from apps.catalog.models import ModelProject
from apps.ct.labeling import project_lock
from apps.ct.models import CTOutboxEvent
from apps.ct.models.evidence import DatasetSnapshot, EvidenceWindow
from apps.ct.models.policy import MaintenancePolicy
from apps.ct.tasks import claim
from apps.production.models import PredictionRecord

pytestmark = pytest.mark.skipif(connection.vendor != "postgresql", reason="Needs PostgreSQL row locks.")


@pytest.fixture
def world():
    owner = get_user_model().objects.create_user("predict-lock@example.com", "password123")
    project = ModelProject.objects.create(owner=owner, name="predict lock")
    champion = project.versions.create(version="1")
    policy = MaintenancePolicy.objects.create(
        project=project, version=1, policy_kind="b0", checksum="a", is_active=True
    )
    snapshot = DatasetSnapshot.objects.create(
        project=project, role="reference", manifest_uri="s3://b/r.json", manifest_checksum="m", schema_checksum="s"
    )
    return project, champion, policy, snapshot


class OpenPredictionInsert:
    """Hold an uncommitted prediction insert on another connection, like the consumer mid-batch."""

    def __init__(self, project, version):
        self.project, self.version = project, version
        self.inserted, self.release = threading.Event(), threading.Event()

    def _run(self):
        try:
            with transaction.atomic():
                PredictionRecord.objects.create(
                    project_id=self.project.pk, model_version_id=self.version.pk, observed_at=timezone.now()
                )
                # Django FKs are DEFERRED: the KEY SHARE locks land when the consumer commits. Force the
                # check now to hold them open, as a commit in flight does.
                connection.cursor().execute("SET CONSTRAINTS ALL IMMEDIATE")
                self.inserted.set()
                self.release.wait(30)
        finally:
            connection.close()

    def __enter__(self):
        self.thread = threading.Thread(target=self._run)
        self.thread.start()
        assert self.inserted.wait(10)

    def __exit__(self, *exc):
        self.release.set()
        self.thread.join()


def _lock_timeout():
    connection.cursor().execute("SET lock_timeout = '1500ms'")


@pytest.mark.django_db(transaction=True)
def test_project_lock_does_not_wait_for_open_prediction_insert(world):
    project, champion, *_ = world
    with OpenPredictionInsert(project, champion):
        _lock_timeout()
        with transaction.atomic():
            project_lock(project.pk)


@pytest.mark.django_db(transaction=True)
def test_event_claim_does_not_wait_for_open_prediction_insert(world):
    project, champion, *_ = world
    event = CTOutboxEvent.objects.create(
        project=project, kind="maintenance", aggregate_id=uuid.uuid4(), idempotency_key="k", available_at=timezone.now()
    )
    with OpenPredictionInsert(project, champion):
        _lock_timeout()
        assert claim(event.pk) is not None


@pytest.mark.django_db(transaction=True)
def test_window_save_does_not_wait_for_open_prediction_insert(world):
    project, champion, policy, snapshot = world
    now = timezone.now()
    with OpenPredictionInsert(project, champion):
        _lock_timeout()
        EvidenceWindow.objects.create(
            project=project,
            champion=champion,
            policy=policy,
            reference_snapshot=snapshot,
            ordinal=1,
            starts_at=now,
            ends_at=now + timedelta(hours=1),
        )


@pytest.mark.django_db(transaction=True)
def test_project_lock_still_excludes_other_ct_writers(world):
    project, *_ = world
    holder, release, locked = None, threading.Event(), threading.Event()

    def hold():
        try:
            with transaction.atomic():
                project_lock(project.pk)
                locked.set()
                release.wait(30)
        finally:
            connection.close()

    holder = threading.Thread(target=hold)
    holder.start()
    assert locked.wait(10)
    try:
        _lock_timeout()
        with pytest.raises(OperationalError), transaction.atomic():
            project_lock(project.pk)
    finally:
        release.set()
        holder.join()

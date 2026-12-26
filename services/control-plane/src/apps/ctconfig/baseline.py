import csv
import hashlib
from datetime import timedelta
from itertools import islice
from tempfile import TemporaryFile
from uuid import uuid4

from botocore.exceptions import BotoCoreError, ClientError
from django.conf import settings
from django.db import transaction
from django.http import Http404
from django.utils import timezone
from rest_framework.exceptions import NotFound

from apps.ct.bootstrap import active_champion
from apps.ct.labeling import project_lock
from apps.ct.models import DatasetSnapshot
from apps.scoring import service
from apps.scoring.models import TERMINAL_STATES, ScoringSession
from common.contracts.validator import checksum
from ct_statistics import fit_atc
from infrastructure.storage.paths import project_prefix

from . import bindings, revisions, snapshots
from .models import BaselineRun
from .revisions import RevisionError

SPLITS = ("reference", "calibration")


def scoring_allowed(project):
    return revisions.enabled(project) and settings.SCORING_ENABLED and project.owner.has_perm("scoring.run_scoring")


def begin(project, revision):
    if not scoring_allowed(project):
        raise NotFound()
    if not revision.checksum or revision.state not in ("published", "superseded"):
        raise RevisionError("feature_blocked", "Publish the revision before computing its baseline.")
    _, available, pin, snapshot = bindings.assess(project, revision.document, published=True)
    required = {"champion_serving", "champion_probability", "threshold", "input_schema_match", "class_mapping_match",
                "dataset_reference", "dataset_calibration"}
    if not required <= available:
        raise RevisionError("feature_blocked", f"Baseline requires {', '.join(sorted(required - available))}.")
    champion = active_champion(project)
    inputs = {**pin, "deployment_pk": project.active_deployment_id, "dataset_sha256": snapshot.digest,
              "revision_sha256": revision.checksum, "features": snapshot.features,
              "split_digests": snapshot.purposes_digests, "split_counts": snapshot.split_counts}
    run, created = BaselineRun.objects.get_or_create(
        project=project, revision=revision, version=champion,
        defaults={"dataset_id": snapshot.snapshot_id, "inputs": inputs},
    )
    if not created:
        if run.state == "computing" or (run.state == "ready" and run.inputs == inputs and not run.invalidated_at):
            return run
        ScoringSession.objects.filter(scope="baseline", subject_id=run.public_id, state__in=TERMINAL_STATES).delete()
        run.inputs, run.state, run.reason, run.result = inputs, "computing", "", {}
        run.invalidated_at = None
        run.save(update_fields=["inputs", "state", "reason", "result", "invalidated_at", "updated_at"])
    total = sum(snapshot.split_counts[role] for role in SPLITS)
    service.create_session(project, champion, "baseline", run.public_id, revision.public_id, total, batch_size=1000)
    return run


def invalid(run, project):
    if not scoring_allowed(project):
        return "not_enabled"
    champion = active_champion(project)
    if (run.invalidated_at or not champion or champion.pk != run.version_id
        or project.active_deployment_id != run.inputs["deployment_pk"]):
        return "champion_changed"
    if run.revision.checksum != run.inputs["revision_sha256"] or run.revision.state not in ("published", "superseded"):
        return "revision_changed"
    try:
        snapshot = snapshots.get_snapshot(project, run.dataset_id)
    except (Http404, NotFound):
        return "source_changed"
    if snapshot.digest != run.inputs["dataset_sha256"]:
        return "source_changed"
    checksums = dict(champion.artifacts.filter(kind__in=bindings.KINDS).values_list("kind", "checksum"))
    if checksums != run.inputs["artifact_checksums"]:
        return "version_changed"


def invalidate_champion(project):
    project.baseline_runs.filter(invalidated_at__isnull=True).exclude(
        inputs__deployment_pk=project.active_deployment_id,
    ).update(invalidated_at=timezone.now())


def validate_scope(session):
    run = BaselineRun.objects.select_related("revision").filter(
        project=session.project, version=session.version, public_id=session.subject_id,
        revision__public_id=session.revision_id, state="computing",
    ).first()
    return invalid(run, session.project) if run else "revision_changed"


class BaselineSource:
    def __init__(self, snapshot):
        self.snapshot = snapshot
        self.offset = -1
        self.rows = None

    def read(self, offset, limit):
        def samples(role):
            for key, features, _ in snapshots.iter_rows(self.snapshot, role):
                yield service.Sample(sample_key(role, key), features)

        skip = 0
        if offset != self.offset:
            self.close()
            reference_count = self.snapshot.split_counts["reference"]
            if offset >= reference_count:
                skip = offset - reference_count
                self.rows = samples("calibration")
            else:
                skip = offset

                def both():
                    yield from samples("reference")
                    yield from samples("calibration")

                self.rows = both()
        try:
            batch = list(islice(self.rows, skip, skip + limit))
        except (Http404, NotFound, ValueError):
            raise service.Stop("source_changed") from None
        except (BotoCoreError, ClientError, OSError):
            raise service.Retryable() from None
        self.offset = offset + len(batch)
        return batch

    def close(self):
        if self.rows is not None:
            self.rows.close()
            self.rows = None
            self.offset = -1


def source_factory(session):
    try:
        run = BaselineRun.objects.get(project=session.project, public_id=session.subject_id)
        return BaselineSource(snapshots.get_snapshot(session.project, run.dataset_id))
    except (BaselineRun.DoesNotExist, Http404, NotFound):
        raise service.Stop("source_changed") from None


def sample_key(role, key):
    return checksum([role, key])


def write_split(run, snapshot, storage, role, predictions):
    pin = run.inputs
    calibration = []
    count = errors = 0
    classes = set()
    prefix = project_prefix(run.project.owner.tenant_id, run.project.public_id)
    with TemporaryFile(mode="w+t", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow([*snapshot.features, "prediction"] if role == "reference" else ["probability", "label"])
        for key, features, label in snapshots.iter_rows(snapshot, role):
            score = next(predictions, None)
            if score is None or score.sample_key != sample_key(role, key) or label not in (0, 1):
                raise service.Stop("source_changed")
            if not score.ok and score.error_code == "invalid_input":
                raise service.Stop("baseline_input_rejected")
            probability = score.positive_class_probability
            if (not score.ok or probability is None or not 0 <= probability <= 1
                or score.decision_threshold != pin["threshold"] or score.calibration_version != pin["calibration_version"]
                or score.class_mapping != pin["class_mapping"]
                or score.prediction != score.class_mapping["1" if probability >= pin["threshold"] else "0"]):
                raise service.Stop("prediction_contract_mismatch")
            count += 1
            classes.add(label)
            if role == "calibration":
                calibration.append((probability, label))
                writer.writerow((probability, label))
            else:
                errors += score.prediction != score.class_mapping[str(label)]
                writer.writerow([*(features[name] for name in snapshot.features), score.prediction])
            if stream.tell() > 128 * 1024**2:
                raise service.Stop("baseline_too_large")
        if count != snapshot.split_counts[role] or (role == "calibration" and classes != {0, 1}):
            raise service.Stop("baseline_split_invalid")
        stream.flush()
        binary = stream.buffer
        binary.seek(0)
        digest = hashlib.file_digest(binary, "sha256").hexdigest()
        size = binary.seek(0, 2)
        binary.seek(0)
        key = f"{prefix}/ct/baselines/{run.public_id}/{digest}/{role}.csv"
        obj = storage.upload_fileobj(binary, key, "text/csv", digest, size)
        if storage.compute_sha256(obj.uri) != digest:
            raise service.Stop("baseline_checksum_mismatch")
    return {"uri": obj.uri, "sha256": digest, "rows": count}, errors, calibration


def result(run, session, storage):
    snapshot = snapshots.get_snapshot(run.project, run.dataset_id)
    if snapshot.digest != run.inputs["dataset_sha256"]:
        raise service.Stop("source_changed")
    predictions = iter(session.samples.order_by("ordinal").iterator(chunk_size=1000))
    reference, errors, _ = write_split(run, snapshot, storage, "reference", predictions)
    calibration, _, pairs = write_split(run, snapshot, storage, "calibration", predictions)
    if next(predictions, None) is not None:
        raise service.Stop("source_changed")
    pin = run.inputs
    return {
        **pin, "calibration_source": {"kind": "version_artifact", "version_id": str(run.version.public_id),
                                     "sha256": pin["artifact_checksums"]["calibration"]},
        "reference_errors": {"rows": reference["rows"], "errors": errors},
        "atc_threshold": fit_atc(pairs, pin["threshold"]), "reference": reference, "calibration": calibration,
    }


@transaction.atomic
def claim(run_id):
    seed = BaselineRun.objects.filter(public_id=run_id).values("project_id").first()
    if not seed:
        return None
    project = project_lock(seed["project_id"])
    run = project.baseline_runs.select_related("revision", "version").filter(public_id=run_id, state="computing").first()
    now = timezone.now()
    if not run or (run.lease_until and run.lease_until > now):
        return None
    session = ScoringSession.objects.filter(scope="baseline", subject_id=run_id, state__in=TERMINAL_STATES).first()
    if not session:
        return None
    reason = invalid(run, project) or (session.stop_reason if session.state != "completed" else "")
    if reason:
        BaselineRun.objects.filter(pk=run.pk).update(state="failed", reason=reason, updated_at=now)
        return None
    run.lease_token, run.lease_until = uuid4(), now + timedelta(minutes=11)
    run.save(update_fields=["lease_token", "lease_until", "updated_at"])
    return run, session


@transaction.atomic
def finish(run, *, outcome=None, reason=""):
    project = project_lock(run.project_id)
    current = project.baseline_runs.select_related("revision").filter(
        pk=run.pk, state="computing", lease_token=run.lease_token, lease_until__gt=timezone.now(),
    ).first()
    if not current:
        return
    reason = invalid(current, project) or reason
    if not reason:
        for role in SPLITS:
            value = outcome[role]
            snapshot = DatasetSnapshot.objects.create(
                project=project, role=role, manifest_uri=value["uri"], manifest_checksum=value["sha256"],
                schema_checksum=outcome["artifact_checksums"]["input_schema"], row_count=value["rows"],
                sealed_at=timezone.now(), metadata={"baseline_id": str(run.public_id)},
            )
            value.update(pk=snapshot.pk, id=str(snapshot.public_id))
        outcome["sha256"] = checksum({k: outcome[k] for k in ("dataset_sha256", "revision_sha256", "artifact_checksums",
                                                              "threshold", "class_mapping", "calibration_version")}
                                      | {role: outcome[role]["sha256"] for role in SPLITS})
    current.state = "failed" if reason else "ready"
    current.reason = reason
    current.result = {} if reason else outcome
    current.lease_token = current.lease_until = None
    current.save(update_fields=["state", "reason", "result", "lease_token", "lease_until", "updated_at"])

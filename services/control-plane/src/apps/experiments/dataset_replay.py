"""Execute the currently authorized window of a dataset-backed Replay."""

import math
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from botocore.exceptions import BotoCoreError, ClientError
from django.db import transaction
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import NotFound

from apps.catalog.models import ModelProject
from apps.ct.evidence import create_window, row_matches
from apps.ct.labeling import digest, project_lock, receipt
from apps.ct.models import CTCommandReceipt
from apps.ctconfig import execution, snapshots
from apps.ctconfig.revisions import RevisionError
from apps.production.models import PredictionRecord
from apps.scoring import service
from common.api.exceptions import Conflict
from ct_statistics import stable_hash

from . import scenarios, session_feedback
from .models import REPLAY_TERMINAL, ReplayScenario, ReplaySession


@transaction.atomic
def create(user, data, key):
    from .replay_sessions import projects, snapshot

    data = {**data, "scenario_id": str(UUID(data["scenario_id"])),
            "rerun_of_session_id": str(UUID(data["rerun_of_session_id"])) if data["rerun_of_session_id"] else None}
    scenario = get_object_or_404(ReplayScenario, project__in=projects(user), public_id=data["scenario_id"])
    project = project_lock(scenario.project_id)
    if project.owner_id != user.pk or not scenarios.allowed(project):
        raise NotFound()

    def apply():
        manifest = scenario.manifest
        revision, source, champion = scenarios.checked_inputs(project, manifest)
        prior_id = data["rerun_of_session_id"]
        prior = get_object_or_404(project.replay_sessions, scenario_input=scenario, public_id=prior_id) if prior_id else None
        if prior and prior.state not in REPLAY_TERMINAL:
            raise Conflict("Finish the previous Replay before running it again.")
        run_number = prior.run_number + 1 if prior else 1
        if run_number > 10000:
            raise Conflict("The Replay has reached its rerun limit.")

        session_id = uuid4()
        document = manifest["document"]
        policy, budget = execution.materialize(
            project, revision.public_id, session_id, document, pool_capacity=manifest["pool_capacity"],
        )
        dataset = source._dataset
        scoring = document["scoring"]
        service.create_session(project, champion, "replay", session_id, revision.public_id, manifest["total"],
                               batch_size=scoring["batch_size"], max_concurrency=scoring["max_concurrency"])
        session = ReplaySession.objects.create(
            public_id=session_id, project=project, policy=policy, policy_version=policy.version,
            config_digest=digest(policy.config), budget=budget, episode_key=budget.episode_key,
            bundle_id=str(scenario.public_id), checksum=scenario.checksum, model=champion.version,
            scenario=document["title"][:160], source_kind="live_version", seed=document["seed"],
            total_windows=manifest["total_windows"], mode=data["mode"], deadline_at=budget.deadline_at,
            scenario_input=scenario, rerun_of_session_id=prior_id, run_number=run_number,
            label_pin={"labels_key": dataset.labels_key, "labels_sha256": dataset.labels_sha256},
        )
        return snapshot(session)

    scope = "dataset-replay"
    old = CTCommandReceipt.objects.filter(project_id=project.pk, scope=scope, key=key).first()
    if old and old.checksum != digest(data):
        raise RevisionError("idempotency_conflict", "Idempotency-Key was already used with a different payload.")
    return receipt(project.pk, scope, key, data, apply)


def scoring_for(session):
    return session.project.scoring_sessions.filter(scope="replay", subject_id=session.public_id).first()


def unavailable(session):
    if not scenarios.allowed(session.project):
        return "Self-service Replay is unavailable for this account."
    manifest = session.scenario_input.manifest
    if session.checksum != digest(manifest) or session.config_digest != digest(session.policy.config):
        return "The pinned Replay manifest or execution policy changed."
    try:
        scenarios.checked_inputs(session.project, manifest)
    except (Http404, NotFound):
        return "The pinned configuration or dataset is unavailable."
    except RevisionError as exc:
        return exc.message
    if not session.budget.deadline_at or session.budget.deadline_at <= timezone.now():
        return "The Replay deadline has passed."


def replay_for(scoring):
    return (scoring.project.replay_sessions.select_related("scenario_input", "policy", "budget")
            .filter(public_id=scoring.subject_id, scenario_input__isnull=False).first())


def validate_scope(scoring):
    session = replay_for(scoring)
    if not session or session.state in (*REPLAY_TERMINAL, "stopping"):
        return "replay_stopped"
    pins = session.scenario_input.manifest["document"]["bindings"]
    if (str(scoring.revision_id) != pins["policy_revision_id"]
        or str(scoring.version.public_id) != pins["champion_version_id"]):
        return "revision_changed"
    if unavailable(session):
        return "replay_input_unavailable"


def window_offsets(session):
    manifest = session.scenario_input.manifest
    size = manifest["window_size"]
    start = session.cursor * size
    return start, min(start + size, manifest["total"])


def batch_limit(scoring):
    session = replay_for(scoring)
    if not session or session.state != "running" or session.current_window_id:
        return 0
    if session.next_window_at and session.next_window_at > timezone.now():
        return 0
    start, end = window_offsets(session)
    return end - scoring.cursor if start <= scoring.cursor < end else 0


def read_window(session):
    start, end = window_offsets(session)
    pins = session.scenario_input.manifest["document"]["bindings"]
    source = snapshots.get_snapshot(session.project, pins["dataset_id"])
    # shortcut: one validated snapshot scan per window, replace with indexed reads for larger snapshots.
    return [row for index, row in enumerate(snapshots.iter_rows(source, "replay", with_clock=True))
            if start <= index < end]


class ReplaySource:
    def __init__(self, scoring):
        self.scoring = scoring
        self.close()

    def close(self):
        self.start = self.end = 0
        self.rows = []

    def read(self, offset, limit):
        if not self.start <= offset < offset + limit <= self.end:
            session = replay_for(self.scoring)
            if session is None:
                raise service.Stop("source_changed")
            self.start, self.end = window_offsets(session)
            if not self.start <= offset < offset + limit <= self.end:
                raise service.Stop("source_changed")
            try:
                self.rows = read_window(session)
            except (Http404, NotFound, ValueError) as exc:
                raise service.Stop("source_changed") from exc
            except (BotoCoreError, ClientError, OSError) as exc:
                raise service.Retryable() from exc
        return [service.Sample(row["sample_id"], row["features"])
                for row in self.rows[offset - self.start:offset - self.start + limit]]


def stop_scoring(session, now):
    scoring = scoring_for(session)
    if not scoring:
        return False
    service.request_stop(scoring.public_id)
    scoring.refresh_from_db()
    if scoring.state == "stopping" and scoring.lease_expires_at > now:
        session.wait_reason = "Waiting for the in-flight scoring batch."
        session.deadline_at = scoring.lease_expires_at
        return True
    return False


def stop_reason(scoring):
    if not scoring or scoring.stop_reason in ("version_unavailable", "version_mismatch"):
        return "The pinned Version is unavailable."
    return f"Replay scoring stopped ({scoring.stop_reason or scoring.state})."


def register_window(claim):
    try:
        rows = read_window(claim)
    except (ValueError, Http404, NotFound):
        rows = None
    except (BotoCoreError, ClientError, OSError):
        return
    with transaction.atomic():
        project = ModelProject.objects.select_for_update(no_key=True).filter(pk=claim.project_id).first()
        if not project:
            return
        session = (project.replay_sessions.select_related("scenario_input", "budget", "policy")
                   .filter(pk=claim.pk, cursor=claim.cursor, version=claim.version, state="running",
                           current_window__isnull=True, feedback_until=claim.feedback_until,
                           feedback_until__gt=timezone.now()).first())
        if not session:
            return
        scoring = scoring_for(session)
        start, end = window_offsets(session)
        reason = unavailable(session)
        if not reason and (not scoring or scoring.state in ("failed", "stopped")):
            reason = stop_reason(scoring)
        if not reason and scoring.cursor != end:
            return
        if not reason:
            reason = _write_window(session, scoring, start, end, rows)
        if reason:
            session.state, session.error = "stopping", reason
            session.wait_reason = "Reconciling outstanding Replay work."
        session.feedback_until = None
        session.version += 1
        session.save(
            update_fields=[
                "state",
                "error",
                "wait_reason",
                "current_window",
                "latest_window_id",
                "next_window_at",
                "feedback_until",
                "version",
                "checked_at",
            ]
        )


def _write_window(session, scoring, start, end, rows):
    document = session.scenario_input.manifest["document"]
    samples = list(scoring.samples.filter(ordinal__gte=start, ordinal__lt=end).order_by("ordinal"))
    if rows is None or len(samples) != len(rows) or len(samples) != end - start:
        return "The pinned Replay sample membership changed."
    records = []
    keys = {}
    for sample, row in zip(samples, rows, strict=True):
        if row["sample_id"] != sample.sample_key:
            return "The pinned Replay sample membership changed."
        if not sample.ok:
            return "The pinned Version rejected a Replay sample."
        if sample.positive_class_probability is None or not 0 <= sample.positive_class_probability <= 1:
            return "The pinned Version returned an invalid calibrated probability."
        if sample.confidence is not None and not math.isfinite(sample.confidence):
            return "The pinned Version returned an invalid confidence."
        record = PredictionRecord(
            public_id=sample.prediction_id, project_id=session.project_id, model_version_id=scoring.version_id,
            replay_session_id=session.public_id, observed_at=scenarios.event_at(document, sample.ordinal),
            features=row["features"], prediction=str(sample.prediction), confidence=sample.confidence,
            positive_class_probability=sample.positive_class_probability, decision_threshold=sample.decision_threshold,
            calibration_version=sample.calibration_version, class_mapping=sample.class_mapping,
        )
        if not row_matches(record, session.policy.config):
            return "The pinned Version returned an incompatible calibrated prediction."
        records.append(record)
        keys[str(sample.prediction_id)] = sample.sample_key
    PredictionRecord.all_objects.bulk_create(records, batch_size=500)
    window = create_window(session.policy, session.budget, scoring.version_id,
                           scenarios.event_at(document, start), scenarios.event_at(document, end), replay_keys=keys)
    session.windows.add(window)
    session.current_window, session.latest_window_id = window, window.public_id
    session.next_window_at = timezone.now() + timedelta(seconds=document["pace"]["window_wall_seconds"])
    session.wait_reason = "Waiting for CT evidence."


def deliver_feedback(session, requests):
    manifest = session.scenario_input.manifest
    doc = manifest["document"]
    clock = doc["label_clock"]
    if clock["mode"] == "never":
        return
    if reason := unavailable(session):
        raise ValueError(reason)
    bindings = doc["bindings"]
    pin = session_feedback.LabelPin(
        session.project.public_id, session.public_id, UUID(bindings["policy_revision_id"]),
        UUID(bindings["dataset_id"]), **session.label_pin,
    )
    for request in requests.select_related("window"):
        window = request.window
        elapsed = (timezone.now() - window.sealed_at).total_seconds() / doc["pace"]["window_wall_seconds"]
        if clock["mode"] == "fixed_delay":
            minimum, maximum = clock["delay_windows_min"], clock["delay_windows_max"]
            ids = request.items.filter(status="reserved").values_list("window_sample__prediction__public_id", flat=True)
            eligible = [
                identity for identity in ids
                if minimum + (maximum - minimum) * stable_hash(
                    session.seed, "label_delay", window.replay_keys[str(identity)]
                ) / 2**64 <= elapsed
            ]
            if not eligible:
                continue
            params = {"eligible_sample_ids": eligible}
        else:
            end = manifest["window_end_clocks"][window.ordinal - 1]
            ticks = elapsed * manifest["window_size"]
            # L1 stores ordinal arrivals as UTC seconds since the epoch in the private label CSV.
            if isinstance(end, int):
                cutoff = datetime.fromtimestamp(end + int(ticks), UTC)
            else:
                cutoff = scenarios.timestamp(end) + timedelta(seconds=ticks * doc["event_clock"]["seconds_per_sample"])
            params = {"label_cutoff": cutoff.isoformat()}
        try:
            session_feedback.deliver(session, pin, request.public_id, **params)
        except ValueError:
            if requests.filter(pk=request.pk, expires_at__gt=timezone.now(), status="pending").exists():
                raise

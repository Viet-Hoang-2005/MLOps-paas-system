"""Demo-only admission, idempotent prediction import and request-scoped feedback."""

import hmac
import re
from datetime import datetime
from uuid import uuid5

import requests
from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.catalog.models import ModelProject
from apps.ct.bootstrap import register_replay, timestamp
from apps.ct.evidence import row_matches
from apps.ct.labeling import digest, issue_evaluator_token, project_lock
from apps.production.models import PredictionRecord
from common.api.exceptions import Conflict
from ct_statistics import POOLS, canonical_json, pool_and_rank

from .replay_bundle import INVALID, approved, catalog, require, rows


def _identity(project, episode, checksum):
    require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,159}", episode))
    return digest([str(project.public_id), episode, checksum])


def _ready(project, episode, policy, m, quotas):
    require(
        settings.CT_ENABLED and settings.RQ1_REPLAY_EVALUATOR_URL and settings.RQ1_REPLAY_EVALUATOR_KEY
        and project.is_active and project.deletion_state == "active" and project.access_mode == "private"
        and policy and policy.policy_kind == "b4" and policy.is_active and policy.project_id == project.pk
    )
    config = policy.config
    champion = m["policy"]["champion"]
    excluded = {"reference_pk", "reference_id", "calibration_pk", "calibration_id"}
    require(
        digest({k: v for k, v in config.items() if k not in excluded}) == policy.checksum
        and config["mode"] == "replay" and config["episode"] == episode
        and all(config[k] == m[k] for k in ("seed", "model", "pilot_lock_sha256", "pool_percent", "threshold", "class_mapping"))
        and config["pilot_model"] == m["policy"] and config["features"] == m["schema"]["feature_order"]
        and config["calibration_version"] == champion["calibration_version"]
        and config["automation_recipe"]["source_snapshot_id"] == m["snapshot_id"]
        and config["automation_recipe"]["files"]["feature_schema.json"]["sha256"] == champion["feature_schema_sha256"]
        and config["reference_errors"] == {k: m["reference"][k] for k in ("rows", "errors")}
        and config["gate_limits"] == m["gate"] and config["quota"] == quotas
    )
    deployment = project.active_deployment
    require(
        deployment and deployment.status == "succeeded" and not deployment.is_staging
        and deployment.version_id == config["champion_pk"] and not deployment.version.deletion_requested
        and deployment.version.project_id == deployment.build.project_id == project.pk
        and deployment.build.version_id == deployment.version_id
    )
    expected = {
        "source": champion["model_sha256"], "calibration": champion["calibration_sha256"],
        "label_mapping": champion["label_mapping_sha256"], "input_schema": champion["input_schema_sha256"],
    }
    if "transformer_sha256" in champion:
        expected["transformer"] = champion["transformer_sha256"]
    artifacts = list(deployment.version.artifacts.filter(kind__in=expected).values_list("kind", "checksum"))
    require(len(artifacts) == len(expected) and dict(artifacts) == expected)
    for role in ("reference", "calibration"):
        require(project.dataset_snapshots.filter(
            pk=config[f"{role}_pk"], public_id=config[f"{role}_id"], role=role,
            sealed_at__isnull=False, schema_checksum=champion["feature_schema_sha256"],
            metadata__source_snapshot_id=m["snapshot_id"], metadata__champion_id=str(deployment.version.public_id),
        ).exists())
    budget = project.label_budgets.filter(episode_key=episode, status="open", deadline_at__gt=timezone.now()).first()
    require(
        budget and budget.seed == m["seed"] and budget.deadline_at == timestamp(config["deadline"])
        and budget.total_quota == sum(quotas.values())
        and all(getattr(budget, f"{pool}_quota") == quotas[pool] for pool in POOLS)
    )
    return budget


def list_bundles(project):
    try:
        entries = catalog(project)
    except INVALID:
        return []
    except OSError:
        raise OSError("Replay catalog unavailable.") from None
    if not entries:
        return []
    policy = project.maintenance_policies.filter(is_active=True).first()
    bundles = []
    for episode, entry in entries.items():
        try:
            m, _, slices, quotas = approved(entry)
            identifier = _identity(project, episode, entry["checksum"])
        except INVALID:
            continue
        except OSError:
            raise OSError("Replay input unavailable.") from None
        issues = []
        try:
            _ready(project, episode, policy, m, quotas)
        except INVALID:
            issues.append("Check the demo Champion, B4 Replay policy, budget and Evaluator configuration.")
        bundles.append({
            "id": identifier, "project_id": str(project.public_id), "project_name": project.name,
            "episode_key": episode, "checksum": entry["checksum"], "total_windows": len(slices),
            "policy_version": policy.version if policy else 0, "source_kind": m["scope"], "issues": issues,
            **{k: m[k] for k in ("model", "scenario", "variant", "seed")},
        })
    return bundles


def _selection(session):
    try:
        entry = catalog(session.project)[session.episode_key]
        require(entry["checksum"] == session.checksum)
        require(_identity(session.project, session.episode_key, session.checksum) == session.bundle_id)
        m, samples, slices, quotas = approved(entry)
        require(session.total_windows == len(slices) and 0 <= session.cursor <= len(slices))
        return m, samples, slices, quotas
    except INVALID:
        raise ValueError("Invalid pinned Replay bundle.") from None
    except OSError:
        raise OSError("Replay input unavailable.") from None


def _context(session, m, quotas, *, lock=False):
    projects = ModelProject.objects.select_related("active_deployment__version", "active_deployment__build")
    if lock:
        projects = projects.select_for_update(of=("self",))
    project = projects.filter(pk=session.project.pk, public_id=session.project.public_id).first()
    require(project)
    policy = project.maintenance_policies.filter(is_active=True).first()
    require(policy and policy == session.policy and policy.checksum == session.policy.checksum
            and policy.config == session.policy.config)
    try:
        return _ready(project, session.episode_key, policy, m, quotas)
    except INVALID:
        raise ValueError("Replay setup changed or unavailable.") from None


def _prediction_id(session, key):
    return uuid5(session.project.public_id, f"{session.bundle_id}:{key}")


def register_next(session):
    m, samples, slices, quotas = _selection(session)
    require(session.cursor < session.total_windows and session.policy.project_id == session.project.pk)
    interval = m["windows"][session.cursor]
    records = {}
    features = m["schema"]["feature_order"]
    numeric = set(m["schema"]["numeric_features"])
    for key, *values, probability, observed in rows(samples, slices[session.cursor]):
        score = float(probability)
        row = PredictionRecord(
            public_id=_prediction_id(session, key), project=session.project,
            model_version_id=session.policy.config.get("champion_pk"), observed_at=datetime.fromisoformat(observed),
            features={name: float(value) if name in numeric else value
                      for name, value in zip(features, values, strict=True)},
            positive_class_probability=score,
            prediction=m["class_mapping"][str(int(score >= m["threshold"]))], class_mapping=m["class_mapping"],
            decision_threshold=m["threshold"], calibration_version=m["policy"]["champion"]["calibration_version"],
        )
        records[row.public_id] = (key, row)
    keys = {str(pk): key for pk, (key, _) in records.items()}
    require(digest(list(keys.values())) == interval["membership_sha256"])
    with transaction.atomic():
        budget = _context(session, m, quotas, lock=True)
        last = budget.windows.order_by("ordinal").last()
        if last:
            require(last.policy_id == session.policy.pk and last.ordinal in (session.cursor, session.cursor + 1))
            if last.ordinal == session.cursor:
                require(last.ends_at == timestamp(interval["starts_at"]) and last.replay_keys)
                require(all(str(_prediction_id(session, key)) == pk for pk, key in last.replay_keys.items()))
        else:
            require(session.cursor == 0)
        existing = PredictionRecord.objects.in_bulk(records, field_name="public_id")
        for pk, row in existing.items():
            expected = records[pk][1]
            require(
                row.project_id == expected.project_id and row.model_version_id == expected.model_version_id
                and row.observed_at == expected.observed_at and row.features == expected.features
                and row.positive_class_probability == expected.positive_class_probability
                and row_matches(row, session.policy.config)
            )
        PredictionRecord.objects.bulk_create([row for pk, (_, row) in records.items() if pk not in existing], batch_size=500)
        window = register_replay(session.project.public_id, {
            "starts_at": interval["starts_at"], "ends_at": interval["ends_at"], "samples": keys,
        })
        require(window.ordinal == session.cursor + 1 and window.budget_id == budget.pk
                and window.champion_id == session.policy.config["champion_pk"])
        if not last or last.ordinal == session.cursor:
            window.verification = {"replay_remaining": m["windows"][-1]["end"] - interval["end"]}
            window.save(update_fields=["verification"])
        return window


def _send(payload, token=None):
    data = canonical_json(payload)
    headers = {"X-Replay-Signature": hmac.digest(settings.RQ1_REPLAY_EVALUATOR_KEY.encode(), data, "sha256").hex()}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    try:
        with requests.Session() as client:
            client.trust_env = False
            response = client.post(
                settings.RQ1_REPLAY_EVALUATOR_URL, headers=headers, data=data,
                timeout=(2, 22 if payload.get("mode") == "session-v1" else 15), allow_redirects=False,
                stream=True,
            )
            with response:
                if response.status_code in (204, 428):
                    return response.status_code
                if response.status_code == 400:
                    raise ValueError("Evaluator rejected the request.")
    except requests.RequestException:
        pass
    raise OSError("Replay Evaluator unavailable.")


def _deliver_request(project_id, request, payload):
    if _send(payload) != 428:
        return
    # Only replace a lost capability if another worker hasn't already replaced it.
    previous = request.evaluator_token_hash
    with transaction.atomic():
        project_lock(project_id)
        request.refresh_from_db()
        if previous != request.evaluator_token_hash:
            return
        try:
            token = issue_evaluator_token(request)
        except Conflict:
            return
    if _send(payload, token) == 428:
        raise OSError("Evaluator could not retain request authorization.")


def deliver_feedback(session):
    m, _, _, quotas = _selection(session)
    budget = _context(session, m, quotas)
    pending = budget.requests.filter(
        status="pending", seed=budget.seed, expires_at__gt=timezone.now(), expires_at__lte=budget.deadline_at,
        window__budget=budget, window__project=session.project, window__policy=session.policy,
        window__in=session.windows.all(),
        window__champion_id=session.policy.config["champion_pk"], window__status="sealed", window__evidence_issue="",
        window__ordinal__lte=session.cursor + int(session.current_window is not None),
    ).select_related("window")
    for request in pending:
        window = request.window
        require(1 <= window.ordinal <= session.total_windows and window.sealed_at and window.replay_keys)
        if window.ordinal > session.cursor:
            require(window == session.current_window)
        interval = m["windows"][window.ordinal - 1]
        require(window.starts_at == timestamp(interval["starts_at"]) and window.ends_at == timestamp(interval["ends_at"]))
        require(request.purpose in POOLS and request.requested_count <= quotas[request.purpose])
        items = {}
        for item in request.items.filter(status="reserved").select_related("window_sample__prediction"):
            sample = item.window_sample
            key = sample.sample_key
            prediction = sample.prediction
            require(
                sample.window_id == window.pk and sample.pool == request.purpose
                and pool_and_rank(budget.seed, key, m["pool_percent"])[0] == request.purpose
                and prediction.project_id == session.project.pk and prediction.model_version_id == window.champion_id
                and prediction.public_id == _prediction_id(session, key)
                and window.replay_keys.get(str(prediction.public_id)) == key
            )
            items[str(item.public_id)] = key
        if not items:
            continue
        payload = {
            "checksum": session.checksum, "request": str(request.public_id), "pool": request.purpose,
            "ordinal": window.ordinal, "sealed_at": window.sealed_at.isoformat(),
            "window_seconds": session.policy.config["window_seconds"], "deadline": request.expires_at.isoformat(),
            "items": items,
        }
        _deliver_request(session.project.pk, request, payload)

"""Owner exports built from Replay records and the P0 report schema."""

import csv
import io
import json
from datetime import UTC
from uuid import uuid5

from apps.ct import candidate
from apps.ct.models import Feedback
from common.display_names import effective_display_name, is_default_display_name
from ct_statistics import POOLS, wilson

from .dataset_replay import scoring_for


def identifier(session):
    return uuid5(session.public_id, "replay.report.v1")


def timestamp(value):
    return value.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def render(session):
    manifest = session.scenario_input.manifest
    scenario, pins = manifest["document"], manifest["pins"]
    windows, details = [], []
    for window in session.windows.filter(sample_count__gt=0).order_by("ordinal"):
        decisions = list(window.decisions.order_by("evaluation_attempt").values_list("action", "reason_code"))
        action, reason = decisions[-1] if decisions else ("pending", "awaiting_decision")
        feedback = list(Feedback.objects.filter(request_item__request__window=window).select_related(
            "prediction", "request_item__request",
        ))
        delays = [max(0, (row.revealed_at - row.request_item.request.requested_at).total_seconds()) for row in feedback]
        quality = None
        if feedback:
            errors = sum(row.prediction.class_mapping.get(row.true_label) != row.prediction.prediction for row in feedback)
            lower, upper = wilson(errors, len(feedback))
            quality = {"estimator": "observed", "metric": "error_rate", "value": errors / len(feedback),
                       "lower": lower, "upper": upper}
        windows.append({
            "ordinal": window.ordinal, "starts_at": timestamp(window.starts_at), "ends_at": timestamp(window.ends_at),
            "samples": window.sample_count, "labels_observed": len(feedback), "quality": quality,
            "decision": action if action in ("hold", "retrain", "pending") else "none", "reason": reason,
        })
        details.append({
            "ordinal": window.ordinal, "decisions": [{"action": action, "reason": reason} for action, reason in decisions],
            "cbpe_error": window.estimator.get("cbpe_error"), "atc_error": window.estimator.get("atc_error"),
            "label_coverage": len(feedback) / window.sample_count,
            "mean_label_delay_seconds": sum(delays) / len(delays) if delays else None,
        })
    runs = list(candidate.runs(session).select_related("training_job", "evaluation_gate", "candidate", "deployment"))
    jobs = [run.training_job for run in runs if run.training_job_id]
    scoring = scoring_for(session)
    ledger = {pool: {metric: getattr(session.budget, f"{pool}_{metric}") for metric in ("quota", "used")} for pool in POOLS}
    report = {
        "kind": "replay.report", "schema_version": 1, "report_id": str(identifier(session)),
        "session_id": str(session.public_id), "generated_at": timestamp(session.checked_at),
        "origin": "simulation", "execution_mode": scenario["execution_mode"], "score_source": scenario["scoring"]["source"],
        "label_source": "user_supplied",
        "pins": {"policy_revision_id": scenario["bindings"]["policy_revision_id"], "policy_checksum": pins["revision_checksum"],
                 "scenario_checksum": session.checksum, "dataset_id": scenario["bindings"]["dataset_id"],
                 "dataset_digest": pins["dataset_digest"], "version_id": pins["version_id"],
                 "image_digest": pins["image_digest"], "seed": session.seed, "event_clock_start": scenario["event_clock"]["start_at"]},
        "windows": windows, "ledger": ledger,
        "cost": {"wall_seconds": max(0, int((session.checked_at - (scoring.created_at if scoring else session.checked_at)).total_seconds())),
                 "predict_calls": scoring.cursor if scoring else 0, "training_jobs": len(jobs),
                 "vcpu_seconds": sum(job.vcpu * job.runtime_seconds for job in jobs)},
        # Replay scores only its pinned Version. It cannot observe a post-cutover window.
        "recovery": {"status": "not_enough_windows" if any(run.cutover_at for run in runs) else "not_applicable",
                     "windows_to_recover": None},
        "missing": [] if any(item["quality"] for item in windows) else ["observed_quality"],
    }
    return {"report": report, "details": {
        "session_display_name": effective_display_name(session.display_name, session.public_id, "replay"),
        "session_is_default_name": is_default_display_name(session.display_name),
        "scenario_display_name": effective_display_name(
            session.scenario_input.display_name, session.scenario_input.public_id, "scenario"
        ),
        "windows": details,
        "label_clock": scenario["label_clock"],
        "label_units_used": sum(row["used"] for row in ledger.values()),
        "batch_dispatches": scoring.batch_dispatches if scoring else None,
        "candidates": [candidate.view(run) for run in runs],
        "recovery_note": "recovery not measured",
    }}


def as_csv(payload):
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["section", "ordinal", "data_json"])
    report, details = payload["report"], payload["details"]
    writer.writerow(["report", "", json.dumps({key: value for key, value in report.items() if key != "windows"})])
    writer.writerow(["details", "", json.dumps({key: value for key, value in details.items() if key != "windows"})])
    for window, evidence in zip(report["windows"], details["windows"], strict=True):
        writer.writerow(["window", window["ordinal"], json.dumps({**window, **evidence})])
    return output.getvalue()

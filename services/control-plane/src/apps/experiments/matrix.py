"""Self-service experiment matrix (policy × scenario × seed) and multi-run comparison."""

import csv
import io
import json
import math
import statistics
from uuid import UUID

from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import NotFound

from apps.ct.labeling import digest, project_lock, receipt
from apps.ct.models import CTCommandReceipt
from apps.ctconfig.revisions import RevisionError
from common.api.exceptions import Conflict
from common.contracts import validator
from common.display_names import (
    coerce_initial_display_name,
    effective_display_name,
    is_default_display_name,
)
from ct_statistics import POOLS

from . import entitlements, replay_report, scenarios
from .models import MATRIX_TERMINAL, REPLAY_TERMINAL, ReplayMatrix, ReplayMatrixCell

COMPARISON_METRICS = (
    "mean_observed_error",
    "total_labels_used",
    "retrain_triggers",
    "label_coverage",
    "wall_seconds",
    "vcpu_seconds",
)


def _issue(path, message, code="invalid_value"):
    return {"code": code, "path": path, "message": message}


def _mean_sd(values):
    clean = [float(v) for v in values if v is not None]
    if not clean:
        return {"mean": None, "sd": None, "n": 0}
    mean = statistics.fmean(clean)
    sd = statistics.stdev(clean) if len(clean) >= 2 else None
    return {"mean": round(mean, 6), "sd": round(sd, 6) if sd is not None else None, "n": len(clean)}


def _parse_uuids(raw, path):
    if not isinstance(raw, list) or not raw:
        return None, [_issue(path, "Select at least one policy revision.")]
    seen, parsed = set(), []
    for index, item in enumerate(raw):
        try:
            value = str(UUID(str(item)))
        except (ValueError, TypeError):
            return None, [_issue(f"{path}/{index}", "Use a valid UUID.")]
        if value not in seen:
            seen.add(value)
            parsed.append(value)
    return parsed, []


def _parse_seeds(raw):
    if not isinstance(raw, list) or not raw:
        return None, [_issue("/seeds", "Provide at least one positive integer seed.")]
    if len(raw) > 20:
        return None, [_issue("/seeds", "Use at most 20 seeds per matrix.")]
    seen, seeds = set(), []
    for index, item in enumerate(raw):
        if isinstance(item, bool) or not isinstance(item, int) or not 1 <= item <= 2147483647:
            return None, [_issue(f"/seeds/{index}", "Seeds must be integers between 1 and 2147483647.")]
        if item not in seen:
            seen.add(item)
            seeds.append(item)
    return seeds, []


def _parse_variants(raw):
    if not isinstance(raw, list) or not raw:
        return None, [_issue("/scenario_variants", "Provide at least one scenario variant.")]
    if len(raw) > 10:
        return None, [_issue("/scenario_variants", "Use at most 10 scenario variants per matrix.")]
    seen, variants = set(), []
    for index, item in enumerate(raw):
        if not isinstance(item, dict):
            return None, [_issue(f"/scenario_variants/{index}", "Scenario variant must be an object.")]
        key = str(item.get("key") or f"s{index + 1}").strip()[:64]
        title = str(item.get("title") or key).strip()[:160]
        if not key or key in seen:
            return None, [_issue(f"/scenario_variants/{index}/key", "Each scenario variant needs a unique key.")]
        seen.add(key)
        required = ("execution_mode", "label_clock", "event_clock", "pace", "limits", "scoring")
        missing = [field for field in required if field not in item]
        if missing:
            return None, [_issue(f"/scenario_variants/{index}", f"Missing fields: {', '.join(missing)}.")]
        variants.append({
            "key": key,
            "title": title,
            "execution_mode": item["execution_mode"],
            "label_clock": item["label_clock"],
            "event_clock": item["event_clock"],
            "pace": item["pace"],
            "limits": item["limits"],
            "scoring": item["scoring"],
        })
    return variants, []


def preview_matrix(project, payload):
    plan = scenarios.replay_plan(project)
    if plan is None:
        raise NotFound()
    max_cells = entitlements.max_matrix_cells(plan)
    response = {
        "valid": False,
        "errors": [],
        "blocked": [],
        "compatibility": {"compatible": False, "dataset_id": None, "version_id": None, "window_size": None,
                          "total_rows": None, "total_windows": None, "score_source": None},
        "cell_count": 0,
        "max_cells": max_cells,
        "estimate": None,
        "cells": [],
        "checksum": None,
    }
    if not isinstance(payload, dict):
        response["errors"] = [_issue("", "Matrix payload must be a JSON object.")]
        return response, None

    title = str(payload.get("title") or "").strip()
    if not title or len(title) > 160:
        response["errors"] = [_issue("/title", "Provide a matrix title up to 160 characters.")]
        return response, None
    description = str(payload.get("description") or "").strip()[:1000]

    policy_ids, errors = _parse_uuids(payload.get("policy_revision_ids"), "/policy_revision_ids")
    if errors:
        response["errors"] = errors
        return response, None
    seeds, errors = _parse_seeds(payload.get("seeds"))
    if errors:
        response["errors"] = errors
        return response, None
    variants, errors = _parse_variants(payload.get("scenario_variants"))
    if errors:
        response["errors"] = errors
        return response, None

    baseline_id = payload.get("baseline_policy_revision_id")
    if baseline_id:
        try:
            baseline_id = str(UUID(str(baseline_id)))
        except (ValueError, TypeError):
            response["errors"] = [_issue("/baseline_policy_revision_id", "Use a valid baseline policy revision ID.")]
            return response, None
        if baseline_id not in policy_ids:
            response["errors"] = [_issue("/baseline_policy_revision_id", "Baseline policy must be one of the selected policies.")]
            return response, None
    else:
        baseline_id = policy_ids[0]

    cell_count = len(policy_ids) * len(variants) * len(seeds)
    response["cell_count"] = cell_count
    if cell_count > max_cells:
        response["errors"] = [_issue("/cells", f"The matrix has {cell_count} runs, exceeding this plan's limit of {max_cells} cells.")]
        return response, None

    found = {
        str(row.public_id): row
        for row in project.config_revisions.filter(public_id__in=policy_ids, state__in=("published", "superseded"))
    }
    revisions = []
    for pid in policy_ids:
        rev = found.get(pid)
        if not rev:
            response["errors"].append(_issue("/policy_revision_ids", f"Published Replay revision {pid} was not found."))
            continue
        if rev.document.get("mode") != "replay":
            response["errors"].append(_issue("/policy_revision_ids", f"Revision v{rev.revision} must use mode 'replay'."))
            continue
        revisions.append(rev)
    if response["errors"]:
        return response, None

    # Enforce identical sample set and window size across all policies in the matrix.
    first_doc = revisions[0].document
    dataset_id = first_doc["bindings"]["dataset_id"]
    version_id = first_doc["bindings"]["champion_version_id"]
    window_size = first_doc["window"]["size_rows"]
    for rev in revisions[1:]:
        doc = rev.document
        if doc["bindings"]["dataset_id"] != dataset_id:
            response["errors"].append(
                _issue("/policy_revision_ids", f"Revision v{rev.revision} uses a different dataset snapshot.")
            )
        if doc["bindings"]["champion_version_id"] != version_id:
            response["errors"].append(
                _issue("/policy_revision_ids", f"Revision v{rev.revision} pins a different Champion Version.")
            )
        if doc["window"]["size_rows"] != window_size:
            response["errors"].append(
                _issue("/policy_revision_ids", f"Revision v{rev.revision} uses a different window size ({doc['window']['size_rows']} vs {window_size}).")
            )
    if response["errors"]:
        return response, None

    cells_preview = []
    cell_plans = []
    total_windows = 0
    total_predictions = 0
    total_wall_seconds = 0
    total_vcpu_seconds = 0
    total_label_quota = dict.fromkeys(POOLS, 0)
    expected_rows = None
    expected_windows = None
    score_source = None
    blocked_seen = []

    ordinal = 0
    for rev in revisions:
        for variant in variants:
            for seed in seeds:
                ordinal += 1
                doc = {
                    "kind": "replay.scenario",
                    "schema_version": 1,
                    "title": f"{variant['title']} · v{rev.revision} · s{seed}"[:160],
                    "seed": seed,
                    "bindings": {
                        "policy_revision_id": str(rev.public_id),
                        "dataset_id": dataset_id,
                        "champion_version_id": version_id,
                    },
                    "scoring": variant["scoring"],
                    "event_clock": variant["event_clock"],
                    "label_clock": variant["label_clock"],
                    "pace": variant["pace"],
                    "limits": variant["limits"],
                    "isolation": "isolated",
                    "execution_mode": variant["execution_mode"],
                }
                cell_res, manifest = scenarios.preview(project, doc)
                cell_entry = {
                    "ordinal": ordinal,
                    "policy_revision_id": str(rev.public_id),
                    "policy_revision_number": rev.revision,
                    "policy_title": rev.document.get("title", f"v{rev.revision}"),
                    "scenario_key": variant["key"],
                    "scenario_title": variant["title"],
                    "seed": seed,
                    "valid": cell_res["valid"] and not cell_res["blocked"],
                    "errors": cell_res["errors"],
                    "blocked": cell_res["blocked"],
                    "windows": cell_res["windows"],
                    "predictions": cell_res["predictions"],
                    "label_quota": cell_res["label_quota"],
                    "estimate": cell_res["estimate"],
                    "checksum": cell_res["checksum"],
                }
                cells_preview.append(cell_entry)
                if not cell_res["valid"]:
                    for err in cell_res["errors"]:
                        response["errors"].append(
                            _issue(f"/cells/{ordinal}{err['path']}", f"[v{rev.revision}/{variant['key']}/s{seed}] {err['message']}", err["code"])
                        )
                if cell_res["blocked"]:
                    for blk in cell_res["blocked"]:
                        if blk not in blocked_seen:
                            blocked_seen.append(blk)
                if manifest is not None:
                    if expected_rows is None:
                        expected_rows = manifest["total"]
                        expected_windows = manifest["total_windows"]
                        score_source = doc["scoring"]["source"]
                    elif manifest["total"] != expected_rows or manifest["total_windows"] != expected_windows:
                        response["errors"].append(
                            _issue(
                                f"/cells/{ordinal}/limits",
                                f"Scenario '{variant['title']}' scores {manifest['total']} rows / {manifest['total_windows']} windows, "
                                f"expected {expected_rows} rows / {expected_windows} windows for fair comparison.",
                            )
                        )
                    total_windows += manifest["total_windows"]
                    total_predictions += manifest["total"]
                    total_wall_seconds += cell_res["estimate"]["wall_seconds"]
                    total_vcpu_seconds += cell_res["estimate"]["vcpu_seconds"]
                    for pool in POOLS:
                        total_label_quota[pool] += manifest["label_quota"][pool]
                    cell_plans.append({
                        "ordinal": ordinal,
                        "policy_revision_id": str(rev.public_id),
                        "policy_revision_number": rev.revision,
                        "policy_title": rev.document.get("title", f"v{rev.revision}")[:160],
                        "scenario_key": variant["key"],
                        "scenario_title": variant["title"],
                        "seed": seed,
                        "manifest": manifest,
                        "checksum": cell_res["checksum"],
                    })

    response["cells"] = cells_preview
    response["blocked"] = blocked_seen
    response["estimate"] = {
        "total_windows": total_windows,
        "total_predictions": total_predictions,
        "total_label_quota": total_label_quota,
        "wall_seconds": total_wall_seconds,
        "vcpu_seconds": total_vcpu_seconds,
    }
    response["compatibility"] = {
        "compatible": not response["errors"] and not blocked_seen and expected_rows is not None,
        "dataset_id": dataset_id,
        "version_id": version_id,
        "window_size": window_size,
        "total_rows": expected_rows,
        "total_windows": expected_windows,
        "score_source": score_source,
    }

    cap_reason = entitlements.matrix_limit_reason(
        plan,
        cell_count=cell_count,
        total_windows=total_windows,
        total_predictions=total_predictions,
        total_candidate_seconds=total_vcpu_seconds,
    )
    if cap_reason:
        response["errors"].append(_issue("/limits", cap_reason))

    if response["errors"] or blocked_seen or len(cell_plans) != cell_count:
        return response, None

    first_pins = cell_plans[0]["manifest"]["pins"]
    spec = {
        "policy_revision_ids": policy_ids,
        "baseline_policy_revision_id": baseline_id,
        "scenario_variants": variants,
        "seeds": seeds,
        "common_pins": {
            "dataset_id": dataset_id,
            "dataset_digest": first_pins["dataset_digest"],
            "version_id": first_pins["version_id"],
            "image_digest": first_pins["image_digest"],
            "window_size": window_size,
            "total_rows": expected_rows,
            "total_windows": expected_windows,
            "score_source": score_source,
        },
        "estimate": response["estimate"],
    }
    matrix_checksum = validator.checksum({"title": title, "spec": spec, "cells": [c["checksum"] for c in cell_plans]})
    response["valid"] = True
    response["checksum"] = matrix_checksum
    return response, {
        "title": title,
        "description": description,
        "baseline_policy_revision_id": baseline_id,
        "spec": spec,
        "checksum": matrix_checksum,
        "cells": cell_plans,
    }


@transaction.atomic
def create_matrix(user, project, payload, key):
    project = project_lock(project.pk)
    if project.owner_id != user.pk or not scenarios.allowed(project):
        raise NotFound()

    def apply():
        if project.replay_matrices.exclude(state__in=MATRIX_TERMINAL).exists():
            raise Conflict("Finish or stop the active Experiment Matrix before creating a new one.")
        preview_res, plan_spec = preview_matrix(project, payload)
        if not preview_res["valid"] or plan_spec is None:
            raise RevisionError(
                "validation_failed" if preview_res["errors"] else "feature_blocked",
                preview_res["errors"][0]["message"] if preview_res["errors"] else "The matrix has blocked features.",
                400 if preview_res["errors"] else 422,
            )
        matrix = ReplayMatrix.objects.create(
            project=project,
            title=plan_spec["title"],
            display_name=coerce_initial_display_name(plan_spec["title"]),
            description=plan_spec["description"],
            baseline_policy_revision_id=plan_spec["baseline_policy_revision_id"],
            spec=plan_spec["spec"],
            checksum=plan_spec["checksum"],
        )
        rows = []
        for cell in plan_spec["cells"]:
            scenario_obj = scenarios.save(project, cell["manifest"], cell["checksum"])
            rows.append(
                ReplayMatrixCell(
                    matrix=matrix,
                    ordinal=cell["ordinal"],
                    policy_revision_id=cell["policy_revision_id"],
                    policy_title=cell["policy_title"],
                    policy_revision_number=cell["policy_revision_number"],
                    scenario_key=cell["scenario_key"],
                    scenario_title=cell["scenario_title"],
                    seed=cell["seed"],
                    scenario_input=scenario_obj,
                )
            )
        ReplayMatrixCell.objects.bulk_create(rows)
        return render_matrix(matrix)

    scope = "replay-matrix"
    old = CTCommandReceipt.objects.filter(project_id=project.pk, scope=scope, key=key).first()
    if old and old.checksum != digest(payload):
        raise RevisionError("idempotency_conflict", "Idempotency-Key was already used with a different payload.")
    return receipt(project.pk, scope, key, payload, apply)


def allowed_matrix_actions(matrix, *, has_failed_cells=False):
    actions = []
    if matrix.state == "ready":
        actions.extend(["start", "stop"])
    elif matrix.state == "running":
        actions.extend(["pause", "stop"])
    elif matrix.state == "pausing":
        actions.extend(["resume", "stop"])
    elif matrix.state == "paused":
        actions.extend(["resume", "stop"])
    if has_failed_cells and matrix.state in ("completed", "failed", "stopped", "paused"):
        actions.append("retry_failed")
    return actions


@transaction.atomic
def command_matrix(user, matrix_id, action, expected_version, key):
    from .tasks import reconcile_matrix

    matrix = get_object_or_404(
        ReplayMatrix.objects.select_related("project"),
        public_id=matrix_id,
        project__owner=user,
        project__is_active=True,
        project__deletion_state="active",
    )
    project = project_lock(matrix.project_id)
    if not scenarios.allowed(project):
        raise NotFound()
    matrix = project.replay_matrices.select_for_update().get(pk=matrix.pk)

    def apply():
        if matrix.version != expected_version:
            raise Conflict("The matrix state changed. Refresh before retrying.")
        failed_exists = matrix.cells.filter(state="failed").exists()
        if action not in allowed_matrix_actions(matrix, has_failed_cells=failed_exists):
            raise Conflict(f"Cannot '{action}' a matrix in state '{matrix.state}'.")

        now = timezone.now()
        should_reconcile = False
        if action == "start":
            if project.replay_sessions.exclude(state__in=REPLAY_TERMINAL).exists():
                raise Conflict("Finish or stop the active Replay before starting the matrix.")
            matrix.state = "running"
            matrix.started_at = matrix.started_at or now
            should_reconcile = True
        elif action == "pause":
            if matrix.cells.filter(state="running").exists():
                matrix.state = "pausing"
            else:
                matrix.state = "paused"
        elif action == "resume":
            active_session = project.replay_sessions.exclude(state__in=REPLAY_TERMINAL).first()
            if active_session and not matrix.cells.filter(session=active_session, state="running").exists():
                raise Conflict("Finish or stop the active Replay before resuming the matrix.")
            matrix.state = "running"
            should_reconcile = True
        elif action == "stop":
            if matrix.cells.filter(state="running").exists():
                matrix.state = "stopping"
                should_reconcile = True
            else:
                matrix.cells.filter(state="queued").update(state="stopped", updated_at=now)
                matrix.state = "stopped"
                matrix.finished_at = now
        elif action == "retry_failed":
            if project.replay_matrices.exclude(pk=matrix.pk).exclude(state__in=MATRIX_TERMINAL).exists():
                raise Conflict("Finish or stop the active Experiment Matrix before retrying failed cells.")
            if project.replay_sessions.exclude(state__in=REPLAY_TERMINAL).exists():
                raise Conflict("Finish or stop the active Replay before retrying failed cells.")
            matrix.cells.filter(state="failed").update(state="queued", error="", summary={}, session=None, updated_at=now)
            matrix.state = "running"
            matrix.finished_at = None
            matrix.error = ""
            should_reconcile = True

        matrix.version += 1
        matrix.save(update_fields=["state", "started_at", "finished_at", "error", "version", "updated_at"])
        if should_reconcile:
            mid = str(matrix.public_id)
            transaction.on_commit(lambda: reconcile_matrix.delay(mid))
        return render_matrix(matrix)

    scope = f"matrix-{matrix.public_id}-{action}"
    body = {"expected_version": expected_version, "action": action}
    old = CTCommandReceipt.objects.filter(project_id=project.pk, scope=scope, key=key).first()
    if old and old.checksum != digest(body):
        raise RevisionError("idempotency_conflict", "Idempotency-Key was already used with a different payload.")
    return receipt(project.pk, scope, key, body, apply)


def summarize_session(session):
    payload = replay_report.render(session)
    report, details = payload["report"], payload["details"]
    windows = report["windows"]
    window_details = details["windows"]
    samples = sum(w["samples"] for w in windows)
    labels_observed = sum(w["labels_observed"] for w in windows)
    obs_errors = [w["quality"]["value"] for w in windows if w["quality"] is not None]
    cbpe_errors = [d["cbpe_error"] for d in window_details if d.get("cbpe_error") is not None]
    atc_errors = [d["atc_error"] for d in window_details if d.get("atc_error") is not None]
    delays = [d["mean_label_delay_seconds"] for d in window_details if d.get("mean_label_delay_seconds") is not None]
    candidates = details["candidates"]
    gate_states = [(row.get("gate") or {}).get("status") for row in candidates]
    manifest = session.scenario_input.manifest
    scenario = manifest["document"]
    return {
        "session_id": str(session.public_id),
        "state": session.state,
        "seed": session.seed,
        "pins": report["pins"],
        "score_source": report["score_source"],
        "window_count": len(windows),
        "total_windows": session.total_windows,
        "samples": samples,
        "labels_observed": labels_observed,
        "label_coverage": round(labels_observed / samples, 6) if samples else None,
        "mean_observed_error": round(statistics.fmean(obs_errors), 6) if obs_errors else None,
        "mean_cbpe_error": round(statistics.fmean(cbpe_errors), 6) if cbpe_errors else None,
        "mean_atc_error": round(statistics.fmean(atc_errors), 6) if atc_errors else None,
        "mean_label_delay_seconds": round(statistics.fmean(delays), 2) if delays else None,
        "total_labels_used": details["label_units_used"],
        "ledger": report["ledger"],
        "retrain_triggers": sum(1 for w in windows if w["decision"] == "retrain"),
        "hold_decisions": sum(1 for w in windows if w["decision"] == "hold"),
        "keep_decisions": sum(1 for w in windows if w["decision"] not in ("retrain", "hold", "pending")),
        "candidates_total": len(candidates),
        "summary_version": 2,
        "comparison_conditions": {
            **comparison_conditions(scenario),
            "window_size": manifest.get("window_size"),
            "planned_samples": manifest.get("total"),
        },
        "candidates_passed": gate_states.count("pass"),
        "candidates_rejected": gate_states.count("fail"),
        "candidates_gate_held": gate_states.count("hold"),
        "candidates_gate_errors": gate_states.count("error"),
        "candidates_not_evaluated": sum(state not in ("pass", "fail", "hold", "error") for state in gate_states),
        "wall_seconds": report["cost"]["wall_seconds"],
        "predict_calls": report["cost"]["predict_calls"],
        "batch_dispatches": details.get("batch_dispatches"),
        "training_jobs": report["cost"]["training_jobs"],
        "vcpu_seconds": report["cost"]["vcpu_seconds"],
        "recovery_status": report["recovery"]["status"],
    }


def comparison_conditions(document):
    return {key: document.get(key) for key in (
        "label_clock", "event_clock", "execution_mode", "limits", "scoring", "window",
    )}


def _compatibility_check(entries):
    if not entries:
        return {"compatible": True, "incompatibilities": [], "pins": None}
    ref = entries[0]
    ref_pins = ref["summary"]["pins"]
    ref_sig = {
        "dataset_id": ref_pins.get("dataset_id"),
        "dataset_digest": ref_pins.get("dataset_digest"),
        "version_id": ref_pins.get("version_id"),
        "image_digest": ref_pins.get("image_digest"),
        "score_source": ref["summary"].get("score_source"),
        "total_windows": ref["summary"].get("total_windows"),
        "window_count": ref["summary"].get("window_count"),
        "samples": ref["summary"].get("samples"),
        "conditions": ref["summary"].get("comparison_conditions"),
    }
    issues = []
    for item in entries[1:]:
        pins = item["summary"]["pins"]
        checks = {
            "dataset_digest": pins.get("dataset_digest"),
            "version_id": pins.get("version_id"),
            "image_digest": pins.get("image_digest"),
            "score_source": item["summary"].get("score_source"),
            "total_windows": item["summary"].get("total_windows"),
            "window_count": item["summary"].get("window_count"),
            "samples": item["summary"].get("samples"),
            "conditions": item["summary"].get("comparison_conditions"),
        }
        for field, val in checks.items():
            if val != ref_sig[field]:
                issues.append({
                    "session_id": item["summary"]["session_id"],
                    "field": field,
                    "expected": ref_sig[field],
                    "actual": val,
                })
    return {"compatible": not issues, "incompatibilities": issues, "pins": ref_sig}


def compare_summaries(entries, *, baseline_policy_id=None):
    """Aggregate completed cell/session summaries by policy × scenario and compute paired seed deltas."""
    scenarios_by_key = {}
    for entry in entries:
        scenarios_by_key.setdefault(entry["scenario_key"], []).append(entry)
    checks = [_compatibility_check(group) for group in scenarios_by_key.values()]
    compatibility = {
        "compatible": all(check["compatible"] for check in checks),
        "incompatibilities": [issue for check in checks for issue in check["incompatibilities"]],
        "pins": checks[0]["pins"] if len(checks) == 1 else None,
    }
    if not entries:
        return {"compatibility": compatibility, "baseline_policy_id": baseline_policy_id, "aggregated": [], "paired": []}

    groups = {}
    for entry in entries:
        key = (entry["policy_revision_id"], entry["scenario_key"])
        group = groups.setdefault(key, {
            "policy_revision_id": entry["policy_revision_id"],
            "policy_title": entry["policy_title"],
            "policy_revision_number": entry.get("policy_revision_number"),
            "scenario_key": entry["scenario_key"],
            "scenario_title": entry["scenario_title"],
            "seeds": [],
            "rows": [],
        })
        group["seeds"].append(entry["seed"])
        group["rows"].append(entry["summary"])

    aggregated = []
    for group in groups.values():
        metrics = {metric: _mean_sd([row.get(metric) for row in group["rows"]]) for metric in COMPARISON_METRICS}
        aggregated.append({
            "policy_revision_id": group["policy_revision_id"],
            "policy_title": group["policy_title"],
            "policy_revision_number": group["policy_revision_number"],
            "scenario_key": group["scenario_key"],
            "scenario_title": group["scenario_title"],
            "seed_count": len(group["rows"]),
            "seeds": sorted(group["seeds"]),
            "metrics": metrics,
        })

    baseline_id = baseline_policy_id or entries[0]["policy_revision_id"]
    by_key = {}
    duplicates = set()
    for entry in entries:
        key = entry["policy_revision_id"], entry["scenario_key"], entry["seed"]
        if key in by_key:
            duplicates.add(key)
        else:
            by_key[key] = entry
    for key in sorted(duplicates):
        by_key.pop(key)
        compatibility["compatible"] = False
        compatibility["incompatibilities"].append({
            "session_id": "", "field": "duplicate_policy_scenario_seed", "expected": 1, "actual": list(key),
        })

    def pairable(left, right):
        if left is None or right is None:
            return False
        for entry in (left, right):
            summary = entry["summary"]
            if (summary["state"] != "completed" or not summary.get("comparison_conditions")
                    or summary["window_count"] != summary["total_windows"]):
                return False
        return _compatibility_check([left, right])["compatible"]
    other_policies = []
    seen_p = set()
    for e in entries:
        pid = e["policy_revision_id"]
        if pid != baseline_id and pid not in seen_p:
            seen_p.add(pid)
            other_policies.append((pid, e["policy_title"], e.get("policy_revision_number")))

    scenario_list = []
    seen_s = set()
    for e in entries:
        sk = e["scenario_key"]
        if sk not in seen_s:
            seen_s.add(sk)
            scenario_list.append((sk, e["scenario_title"]))

    all_seeds = sorted({e["seed"] for e in entries})
    paired = []
    for pid, ptitle, pnum in other_policies:
        for sk, stitle in scenario_list:
            matched_seeds = [
                seed for seed in all_seeds
                if pairable(by_key.get((baseline_id, sk, seed)), by_key.get((pid, sk, seed)))
            ]
            if not matched_seeds:
                continue
            metric_deltas = {}
            for metric in COMPARISON_METRICS:
                deltas = []
                for seed in matched_seeds:
                    base_val = by_key[(baseline_id, sk, seed)]["summary"].get(metric)
                    comp_val = by_key[(pid, sk, seed)]["summary"].get(metric)
                    if base_val is not None and comp_val is not None and not (math.isnan(base_val) or math.isnan(comp_val)):
                        deltas.append(float(comp_val) - float(base_val))
                metric_deltas[metric] = _mean_sd(deltas)
            paired.append({
                "baseline_policy_id": baseline_id,
                "policy_revision_id": pid,
                "policy_title": ptitle,
                "policy_revision_number": pnum,
                "scenario_key": sk,
                "scenario_title": stitle,
                "paired_seeds": matched_seeds,
                "n_pairs": len(matched_seeds),
                "deltas": metric_deltas,
            })

    return {
        "compatibility": compatibility,
        "baseline_policy_id": baseline_id,
        "aggregated": aggregated,
        "paired": paired,
    }


def render_matrix(matrix, *, baseline_policy_id=None, include_cells=True):
    cells = list(matrix.cells.select_related("session", "scenario_input").order_by("ordinal", "pk"))
    counts = {state: 0 for state in ReplayMatrixCell.STATES}
    for cell in cells:
        counts[cell.state] = counts.get(cell.state, 0) + 1
    has_failed = counts["failed"] > 0

    data = {
        "id": str(matrix.public_id),
        "display_name": effective_display_name(matrix.display_name, matrix.public_id, "matrix"),
        "is_default_name": is_default_display_name(matrix.display_name),
        "project_id": str(matrix.project.public_id),
        "title": matrix.title,
        "description": matrix.description,
        "state": matrix.state,
        "version": matrix.version,
        "checksum": matrix.checksum,
        "error": matrix.error or None,
        "baseline_policy_revision_id": str(matrix.baseline_policy_revision_id),
        "spec": matrix.spec,
        "counts": {"total": len(cells), **counts},
        "allowed_actions": allowed_matrix_actions(matrix, has_failed_cells=has_failed),
        "created_at": matrix.created_at.isoformat(),
        "started_at": matrix.started_at.isoformat() if matrix.started_at else None,
        "finished_at": matrix.finished_at.isoformat() if matrix.finished_at else None,
    }
    if not include_cells:
        return data

    cell_views = []
    completed_entries = []
    for cell in cells:
        summary = cell.summary or None
        if cell.state == "completed" and cell.session_id and (not summary or summary.get("summary_version") != 2):
            try:
                summary = summarize_session(cell.session)
            except (KeyError, TypeError, ValueError):
                summary = None
        elif summary and summary.get("summary_version") != 2:
            summary = None
        cell_views.append({
            "id": str(cell.public_id),
            "ordinal": cell.ordinal,
            "policy_revision_id": str(cell.policy_revision_id),
            "policy_title": cell.policy_title,
            "policy_revision_number": cell.policy_revision_number,
            "scenario_key": cell.scenario_key,
            "scenario_title": cell.scenario_title,
            "seed": cell.seed,
            "scenario_id": str(cell.scenario_input.public_id),
            "scenario_display_name": effective_display_name(
                cell.scenario_input.display_name, cell.scenario_input.public_id, "scenario"
            ),
            "session_id": str(cell.session.public_id) if cell.session_id else None,
            "session_display_name": (
                effective_display_name(cell.session.display_name, cell.session.public_id, "replay")
                if cell.session_id
                else None
            ),
            "session_state": cell.session.state if cell.session_id else None,
            "state": cell.state,
            "error": cell.error or None,
            "summary": summary,
        })
        if cell.state == "completed" and summary:
            completed_entries.append({
                "policy_revision_id": str(cell.policy_revision_id),
                "policy_title": cell.policy_title,
                "policy_revision_number": cell.policy_revision_number,
                "scenario_key": cell.scenario_key,
                "scenario_title": cell.scenario_title,
                "seed": cell.seed,
                "summary": summary,
            })

    chosen_baseline = str(baseline_policy_id or matrix.baseline_policy_revision_id)
    data["cells"] = cell_views
    data["comparison"] = compare_summaries(completed_entries, baseline_policy_id=chosen_baseline)
    return data


def compare_ad_hoc_sessions(sessions_qs, *, baseline_policy_id=None):
    rows = list(sessions_qs.select_related("scenario_input", "policy", "budget", "project"))
    if len(rows) < 2:
        raise RevisionError("validation_failed", "Select at least two finished Replay sessions to compare.", 400)
    if len(rows) > 20:
        raise RevisionError("validation_failed", "Compare at most 20 Replay sessions at once.", 400)
    entries = []
    session_views = []
    for session in rows:
        if session.state not in REPLAY_TERMINAL:
            raise RevisionError("feature_blocked", f"Replay {session.public_id} is not finished yet.", 409)
        manifest = session.scenario_input.manifest
        doc = manifest["document"]
        policy_id = doc["bindings"]["policy_revision_id"]
        rev = session.project.config_revisions.filter(public_id=policy_id).first()
        policy_title = (
            effective_display_name(rev.display_name, rev.public_id, "config")
            if rev
            else policy_id[:8]
        )
        policy_num = rev.revision if rev else None
        scenario_display_name = effective_display_name(
            session.scenario_input.display_name, session.scenario_input.public_id, "scenario"
        )
        session_display_name = effective_display_name(session.display_name, session.public_id, "replay")
        summary = summarize_session(session)
        entry = {
            "policy_revision_id": policy_id,
            "policy_title": policy_title,
            "policy_revision_number": policy_num,
            "scenario_key": validator.checksum(comparison_conditions(doc)),
            "scenario_title": scenario_display_name,
            "seed": session.seed,
            "summary": summary,
        }
        entries.append(entry)
        session_views.append({
            "session_id": str(session.public_id),
            "session_display_name": session_display_name,
            "scenario_title": scenario_display_name,
            "policy_revision_id": policy_id,
            "policy_title": policy_title,
            "policy_revision_number": policy_num,
            "seed": session.seed,
            "state": session.state,
            "summary": summary,
        })
    comparison = compare_summaries(entries, baseline_policy_id=baseline_policy_id)
    if comparison["compatibility"]["compatible"]:
        comparison["compatibility"] = _compatibility_check(entries)
    return {"sessions": session_views, **comparison}


def export_matrix_csv(payload):
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["section", "ordinal", "data_json"])
    meta = {k: v for k, v in payload.items() if k not in ("cells", "comparison")}
    writer.writerow(["matrix", "", json.dumps(meta)])
    for cell in payload.get("cells", []):
        writer.writerow(["cell", cell["ordinal"], json.dumps(cell)])
    comparison = payload.get("comparison", {})
    for idx, row in enumerate(comparison.get("aggregated", []), start=1):
        writer.writerow(["aggregated", idx, json.dumps(row)])
    for idx, row in enumerate(comparison.get("paired", []), start=1):
        writer.writerow(["paired", idx, json.dumps(row)])
    return output.getvalue()

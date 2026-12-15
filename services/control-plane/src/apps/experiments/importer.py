"""Trusted offline import only. HTTP workers do not need Replay or access to run directories."""

import csv
import hashlib
import json
import re
from uuid import UUID

from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Max

from models.dataset_snapshot import canonical_json
from replay.demo.protocol import load
from replay.pilot_data import json_digest
from replay.rq1.contracts import POLICIES, design_and_lock, variants
from replay.rq1.recovery import summarize_candidate
from replay.rq1.report import cell, detection, paired

from .extensions import ablation_rows, attach_groups
from .models import BenchmarkCell, BenchmarkReport, BlockedCell, PairedRow
from .selectors import linked_run


def read_json(path, checksum, *, summary=False):
    if path.is_symlink():
        raise ValueError(f"Unexpected symlink: {path.name}")
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != checksum:
        raise ValueError(f"Checksum mismatch: {path.name}")
    data = json.loads(raw)
    if summary and type(data.get("version")) is int and data["version"] == 2:
        return data
    return version_one(data, path)


def version_one(data, path):
    if type(data.get("version")) is not int or data["version"] != 1:
        raise ValueError(f"Unsupported schema: {path.name}")
    return data


def check_csv(path, rows):
    columns = sorted({key for row in rows for key in row})
    if path.is_symlink():
        raise ValueError(f"Unexpected symlink: {path.name}")
    with path.open(encoding="utf-8", newline="") as stream:
        reader = csv.reader(stream, strict=True)
        if next(reader, None) != columns:
            raise ValueError(f"Header mismatch: {path.name}")
        for row, values in zip(rows, reader, strict=True):
            if values != ["" if row.get(key) is None else str(row[key]) for key in columns]:
                raise ValueError(f"Row mismatch: {path.name}")


def key(row):
    return row["episode"], row["policy"], row["ablation"]


def run_entries(paths, scope):
    entries = {}
    for path in paths:
        if path.is_symlink():
            raise ValueError("Unexpected index symlink.")
        index = version_one(json.loads(path.read_bytes()), path)
        for entry in index["cells"]:
            if entry["scope"] != scope or key(entry) in entries:
                raise ValueError("Unexpected scope or duplicate run cell.")
            entries[key(entry)] = (path.parent.resolve(), entry)
    return entries


def matrix(design, models, seeds):
    expected = {}
    for model in sorted(models):
        policies = [(policy, None) for policy in POLICIES]
        if model == "baf-mlp":
            policies.extend(("B4", name) for name in design["ablations"])
        for seed in seeds:
            for scenario, variant in variants(design, model):
                episode = f"{model}/{seed}/{scenario}/{variant}"
                for policy, ablation in policies:
                    expected[episode, policy, ablation] = {
                        "model": model,
                        "seed": seed,
                        "scenario": scenario,
                        "variant": variant,
                    }
    return expected


def scored_cell(root, entry, row, candidate, lock, design):
    path = root / entry["result"]
    if not path.resolve().is_relative_to(root) or path.name != "result.json":
        raise ValueError("Result outside run directory.")
    result = read_json(path, entry["result_sha256"])
    timing = path.with_name("timing.json")
    if timing.is_file():
        if timing.is_symlink():
            raise ValueError("Unexpected timing symlink.")
        result["timing"] = json.loads(timing.read_bytes())
    truth, evidence = result["evaluation"]["windows"], result["evidence"]
    if not truth or result["metrics"] != detection(truth, evidence, result["decisions"]):
        raise ValueError("Inconsistent scored metrics.")
    for counts in result["labels_opened"].values():
        total, positives = counts["rows"], counts["positives"]
        if type(total) is not int or type(positives) is not int or not 0 <= positives <= total:
            raise ValueError("Invalid label counts.")
    for metric in ("primary", "brier", "evaluation_wall_seconds"):
        if row[metric] is not None and type(row[metric]) not in (float, int):
            raise ValueError(f"Invalid {metric}.")
    if set(result["labels_opened"]) != {"verify", "train", "gate"} or canonical_json(cell(result)) != canonical_json(
        row
    ):
        raise ValueError("Summary differs from the run result.")
    timeline = []
    for score, estimate in zip(truth, evidence, strict=True):
        if score["ordinal"] != estimate["ordinal"] or score["ordinal"] != len(timeline) + 1:
            raise ValueError("Inconsistent window order.")
        point = {
            name: score[name] for name in ("ordinal", "rows", "positives", "stressed_rows", "error", "primary", "brier")
        }
        point.update(cbpe=estimate["cbpe"], atc=estimate["atc"])
        if type(score["harm"]) is not bool or any(
            v is not None and type(v) not in (float, int) for v in point.values()
        ):
            raise ValueError("Invalid window metrics.")
        timeline.append({**point, "harm": score["harm"]})
    run_id = UUID(result["ct_run_id"]) if "ct_run_id" in result else None
    if candidate is not None:
        computed = summarize_candidate(result, candidate, lock, design)
        if canonical_json(computed) != canonical_json(candidate["summary"]):
            raise ValueError("Candidate summary differs from the sealed evidence.")
        row = {
            **row,
            "candidate": {**computed, **{k: candidate[k] for k in ("source", "version", "measured_at", "future")}},
        }
    return BenchmarkCell(row=row, timeline=timeline, ct_run_id=run_id)


def validate_bundle(directory, paths, scope, checksum):
    summary = read_json(directory / "summary.json", checksum, summary=True)
    rows, pairs = summary["cells"], summary["paired"]
    fields = {"version", "cells", "paired"}
    candidates = {}
    if summary["version"] == 2:
        fields.update({"subgroups", "ablations"})
        if "candidates" in summary:
            fields.add("candidates")
        if not all(isinstance(summary.get(name, []), list) for name in ("subgroups", "ablations", "candidates")):
            raise ValueError("Invalid supplemental rows.")
        for candidate in summary.get("candidates", []):
            if key(candidate) in candidates:
                raise ValueError("Duplicate Candidate.")
            candidates[key(candidate)] = candidate
    if set(summary) != fields or not rows or not isinstance(rows, list):
        raise ValueError("Expected a non-empty summary.")
    if candidates:
        _, design, lock = load()
    else:
        design, lock = design_and_lock()
    digest = json_digest(design)
    seeds = lock["benchmark_seeds" if scope == "benchmark" else "pilot_seeds"]
    expected = matrix(design, {row["episode"].split("/")[0] for row in rows}, seeds)
    entries = run_entries(paths, scope)
    completed, blocked, manifests = [], [], {}
    for row in rows:
        identity = key(row)
        if identity not in expected or identity not in entries or row["scope"] != scope:
            raise ValueError("Unknown or duplicate cell, seed or scope.")
        dimensions = expected.pop(identity)
        root, entry = entries.pop(identity)
        if row["status"] == "BLOCKED":
            if (
                row != entry
                or set(row) != {"episode", "policy", "scope", "ablation", "status", "reason"}
                or not isinstance(row["reason"], str)
                or not row["reason"].strip()
            ):
                raise ValueError("Invalid blocked cell.")
            blocked.append({**row, **dimensions})
            continue
        manifest = row["manifest_sha256"]
        if (
            row["status"] != "COMPLETED"
            or entry["status"] != "COMPLETED"
            or row["design_sha256"] != digest
            or any(row[k] != v for k, v in dimensions.items())
            or not re.fullmatch("[0-9a-f]{64}", manifest)
            or entry["manifest_sha256"] != manifest
            or manifests.setdefault(row["episode"], manifest) != manifest
        ):
            raise ValueError("Invalid cell dimensions, design or manifest.")
        completed.append(scored_cell(root, entry, row, candidates.pop(identity, None), lock, design))
    if entries or candidates or len(set(manifests.values())) != len(manifests):
        raise ValueError("Incomplete summary or reused episode manifest.")
    cells = [item.row for item in completed]
    if canonical_json(paired(cells)) != canonical_json(pairs):
        raise ValueError("Paired results differ from Replay.")
    check_csv(directory / "cells.csv", rows)
    check_csv(directory / "paired.csv", pairs)
    present = sorted({row["seed"] for row in cells})
    # Materialize each seed with the same pairing rules before filtering the comparison side.
    comparisons = [PairedRow(row=row) for row in pairs]
    for seed in present:
        comparisons.extend(PairedRow(row=row, seed=seed) for row in paired([r for r in cells if r["seed"] == seed]))
    if summary["version"] == 2:
        for row in cells:
            candidate = row.setdefault("candidate", None)
            source = "simulated" if scope == "fixture" else "READY_FOR_RETRAIN" if row["ready_for_retrain"] else scope
            row.update(source=candidate["source"] if candidate else source, subgroups=[])
        attach_groups(cells, summary["subgroups"], scope)
        comparisons.extend(PairedRow(row=row) for row in ablation_rows(cells, summary["ablations"], scope, design))
    return completed, blocked, comparisons, digest, present, list(expected), summary["version"]


def publish(directory, paths, owner_id, source, name, checksum):
    if not name or len(name) > 160:
        raise ValueError("A report name of 1–160 characters is required.")
    scope = "benchmark" if source == "real_pipeline" else source
    completed, blocked, comparisons, digest, present, missing, schema_version = validate_bundle(
        directory, paths, scope, checksum
    )
    rows = [item.row for item in completed] + blocked
    with transaction.atomic():
        owner = get_user_model().objects.select_for_update().get(public_id=owner_id, is_active=True, deleted_at=None)
        if not owner.has_perm("experiments.view_benchmarkreport"):
            raise ValueError("Owner requires research access.")
        if source == "real_pipeline" and (not completed or any(not item.ct_run_id for item in completed)):
            raise ValueError("Real pipeline reports require CT runs.")
        for item in completed:
            if source == "real_pipeline" and (item.row.get("candidate") or {}).get("source") == "offline_candidate":
                raise ValueError("An offline Candidate is not a CT run.")
            if item.ct_run_id and (scope != "benchmark" or not linked_run(item, owner)):
                raise ValueError("Unverified CT run.")
        reports = BenchmarkReport.objects.filter(owner=owner)
        existing = reports.filter(checksum=checksum).first()
        if existing:
            return existing
        version = reports.filter(name=name).aggregate(last=Max("version", default=0))["last"] + 1
        _, lock = design_and_lock()
        report = BenchmarkReport.objects.create(
            owner=owner,
            name=name,
            source_kind=source,
            version=version,
            checksum=checksum,
            schema_version=schema_version,
            scope=scope,
            design_sha256=digest,
            seeds_present=present,
            expected_seeds=lock["pilot_seeds" if source == "pilot" else "benchmark_seeds"],
            missing_cells=missing,
            dimensions={
                "models": sorted({row["model"] for row in rows}),
                "scenarios": sorted({row["scenario"] for row in rows}),
                "variants": sorted({row["variant"] for row in rows}),
                "policies": sorted({row["policy"] for row in rows}),
            },
        )
        for item in completed + comparisons:
            item.report = report
        BenchmarkCell.objects.bulk_create(completed)
        BlockedCell.objects.bulk_create(BlockedCell(report=report, row=row) for row in blocked)
        PairedRow.objects.bulk_create(comparisons)
        return report

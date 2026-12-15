import hashlib
import json
import shutil
import subprocess
import sys
from io import StringIO
from pathlib import Path

import pytest
from django.contrib.auth.models import Permission
from django.core.management import call_command
from django.core.management.base import CommandError
from rest_framework.test import APIClient

from apps.catalog.models import ModelProject
from apps.ct.models import MaintenanceDecision, MaintenanceRun
from apps.ct.tests import test_core
from apps.experiments.models import BenchmarkReport

ROOT = Path(__file__).resolve().parents[6]
BASE = "/api/experiments/benchmarks/"
pytestmark = pytest.mark.django_db
case = test_core.case


@pytest.fixture(scope="module")
def replay(tmp_path_factory):
    root = tmp_path_factory.mktemp("rq1")

    def cli(*arguments):
        subprocess.run([sys.executable, "-m", "replay.rq1", *arguments], cwd=ROOT, check=True)

    cli(
        "prepare",
        "baf-mlp",
        "fixture",
        root / "public",
        root / "private",
        "--scenario",
        "S0",
        "--seed",
        "1701",
        "--seed",
        "1702",
    )
    cli(
        "run",
        next((root / "public").glob("index-*.json")),
        root / "runs",
        "--restricted",
        root / "private",
        "--policy",
        "B0",
        "--policy",
        "B4",
    )
    cli("summarize", root / "summary", root / "runs/run-index.json")
    return root


@pytest.fixture
def bundle(replay, tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT))
    for name in ("summary", "runs"):
        shutil.copytree(replay / name, tmp_path / name)
    return tmp_path


@pytest.fixture
def owner(django_user_model):
    user = django_user_model.objects.create_user("research@example.com")
    user.user_permissions.add(Permission.objects.get(codename="view_benchmarkreport"))
    return user


def publish(bundle, owner, *, source="fixture", checksum=None):
    output, warnings = StringIO(), StringIO()
    summary = bundle / "summary"
    digest = hashlib.sha256((summary / "summary.json").read_bytes()).hexdigest()
    call_command(
        "import_benchmark",
        str(summary),
        "--owner",
        str(owner.public_id),
        "--name",
        "RQ1",
        "--checksum",
        checksum or digest,
        "--source-kind",
        source,
        "--run-index",
        str(bundle / "runs/run-index.json"),
        stdout=output,
        stderr=warnings,
    )
    assert ("1703" if source == "pilot" else "2103") in warnings.getvalue()
    return output.getvalue().strip()


def client_for(user):
    client = APIClient()
    client.force_authenticate(user)
    return client


def test_sealed_report_and_detail(bundle, owner):
    client = client_for(owner)
    report = publish(bundle, owner)
    summary = json.loads((bundle / "summary/summary.json").read_bytes())
    [metadata] = client.get(BASE).json()
    assert metadata["id"] == report
    assert metadata["source_kind"] == "fixture"
    assert metadata["version"] == metadata["schema_version"] == 1
    assert metadata["seeds_present"] == [1701, 1702]
    assert metadata["missing_seeds"] == metadata["expected_seeds"] == [2101, 2102, 2103]
    results = client.get(f"{BASE}{report}/results/").json()
    assert results == {
        "benchmark": metadata,
        "filters": {},
        "cells": results["cells"],
        "paired": summary["paired"],
        "blocked": [],
    }
    ids = [cell.pop("cell_id") for cell in results["cells"]]
    assert results["cells"] == summary["cells"]
    assert results["cells"][0]["detection_rate"] is None
    assert len(set(ids)) == 4
    detail = client.get(f"{BASE}{report}/cells/{ids[0]}/").json()
    assert detail["cell"] == {**summary["cells"][0], "cell_id": ids[0]}
    assert detail["ct_run_url"] is None
    assert len(detail["timeline"]) == 6
    assert set(detail["timeline"][0]) == {
        "ordinal",
        "rows",
        "positives",
        "stressed_rows",
        "harm",
        "error",
        "primary",
        "brier",
        "cbpe",
        "atc",
    }
    assert publish(bundle, owner) == report
    assert client.get(f"{BASE}{report}/results/").json()["cells"][0]["cell_id"] == ids[0]


def test_seed_filter_preserves_baseline(bundle, owner):
    from replay.rq1.report import paired

    url = f"{BASE}{publish(bundle, owner)}/results/"
    client = client_for(owner)
    rows = json.loads((bundle / "summary/summary.json").read_bytes())["cells"]
    filters = dict(model="baf-mlp", scenario="S0", variant="base", seed=1702, policy="B0", ablation="none")
    result = client.get(url, filters).json()
    assert result["filters"] == {**filters, "ablation": None}
    [cell] = result["cells"]
    assert cell["policy"] == "B0" and cell["seed"] == 1702
    assert result["paired"] == paired([row for row in rows if row["seed"] == 1702])
    assert result["paired"] and all(row["sd_b4_minus_comparison"] is None for row in result["paired"])
    for key, value in dict(
        model="diabetes-logreg", scenario="S1", variant="age", seed=1703, policy="B2-ATC", ablation="no-audit"
    ).items():
        empty = client.get(url, {key: value}).json()
        assert empty["cells"] == empty["paired"] == empty["blocked"] == []
    for query in ("seed=oops", "seed=1701&seed=1702", "other=1"):
        assert client.get(f"{url}?{query}").status_code == 400


def test_owner_and_research_permission_required(bundle, owner, django_user_model):
    report = publish(bundle, owner)
    url = f"{BASE}{report}/results/"
    cell_id = client_for(owner).get(url).json()["cells"][0]["cell_id"]
    detail = f"{BASE}{report}/cells/{cell_id}/"
    other = django_user_model.objects.create_user("project@example.com")
    ModelProject.objects.create(owner=other, name="Research")
    for path in (BASE, url, detail):
        assert APIClient().get(path).status_code == 401
        assert client_for(other).get(path).status_code == 403
    other.user_permissions.add(Permission.objects.get(codename="view_benchmarkreport"))
    client = client_for(django_user_model.objects.get(pk=other.pk))
    assert client.get(BASE).json() == []
    assert client.get(url).status_code == client.get(detail).status_code == 404
    owner.user_permissions.clear()
    assert client_for(django_user_model.objects.get(pk=owner.pk)).get(url).status_code == 403


def test_blocked_is_distinct_from_unrun_and_creates_new_version(bundle, owner):
    from replay.rq1.report import summarize

    first = publish(bundle, owner)
    index = bundle / "runs/run-index.json"
    entries = json.loads(index.read_bytes())
    blocked = {
        "episode": "baf-mlp/1703/S3/age",
        "scope": "fixture",
        "policy": "B4",
        "ablation": "no-audit",
        "status": "BLOCKED",
        "reason": "Insufficient samples",
    }
    entries["cells"].append(blocked)
    index.write_text(json.dumps(entries))
    shutil.rmtree(bundle / "summary")
    summarize([index], bundle / "summary")
    second = publish(bundle, owner)
    client = client_for(owner)
    assert [r["version"] for r in client.get(BASE).json()] == [2, 1]
    old = client.get(f"{BASE}{first}/results/").json()
    assert old["blocked"] == []
    assert client.get(f"{BASE}{second}/cells/{old['cells'][0]['cell_id']}/").status_code == 404
    url = f"{BASE}{second}/results/"
    data = client.get(url, {"seed": 1703, "ablation": "no-audit"}).json()
    assert data["cells"] == data["paired"] == []
    assert data["blocked"] == [{**blocked, "scenario": "S3", "variant": "age", "model": "baf-mlp", "seed": 1703}]
    assert data["benchmark"]["seeds_present"] == [1701, 1702]
    assert client.get(url, {"seed": 1701}).json()["blocked"] == []
    missing = BenchmarkReport.objects.get(public_id=second).missing_cells
    assert ["baf-mlp/1703/S3/age", "B4", "no-audit"] not in missing
    assert ["baf-mlp/1703/S3/age", "B0", None] in missing


def test_ct_link_requires_exact_run_and_owner(bundle, case, owner):
    from replay.rq1.report import summarize

    decision = MaintenanceDecision.objects.create(
        window=case.window,
        policy=case.window.policy,
        expected_champion=case.champion,
        action="retrain",
        reason_code="test",
    )
    run = MaintenanceRun.objects.create(project=case.project, decision=decision, expected_champion=case.champion)
    index = bundle / "runs/run-index.json"
    entry = json.loads(index.read_bytes())["cells"][1]
    path = index.parent / entry["result"]
    result = json.loads(path.read_bytes())
    # Synthetic linkage only. Replay v1 does not produce CT run IDs.
    entry.update(scope="benchmark", episode="baf-mlp/2101/S0/base")
    result.update(scope=entry["scope"], episode=entry["episode"], seed=2101, ct_run_id=str(run.public_id))
    path.write_text(json.dumps(result))
    entry["result_sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
    index.write_text(json.dumps({"version": 1, "cells": [entry]}))
    shutil.rmtree(bundle / "summary")
    summarize([index], bundle / "summary")
    case.budget.episode_key, case.budget.seed = entry["episode"], 2101
    case.budget.save()
    with pytest.raises(CommandError, match="Unverified CT run"):
        publish(bundle, owner, source="real_pipeline")
    researcher = case.project.owner
    researcher.user_permissions.add(Permission.objects.get(codename="view_benchmarkreport"))
    report = publish(bundle, researcher, source="real_pipeline")
    client = client_for(researcher)
    results = client.get(f"{BASE}{report}/results/").json()
    assert results["benchmark"]["missing_seeds"] == [2102, 2103]
    url = f"{BASE}{report}/cells/{results['cells'][0]['cell_id']}/"
    assert (
        client.get(url).json()["ct_run_url"]
        == f"/api/projects/{case.project.public_id}/ct/maintenance-runs/{run.public_id}/"
    )
    case.budget.seed = 2102
    case.budget.save()
    assert client.get(url).json()["ct_run_url"] is None


def test_reused_manifest_across_seeds_is_rejected_even_when_csv_and_results_agree(bundle, owner):
    from replay.rq1.report import summarize

    index = bundle / "runs/run-index.json"
    entries = json.loads(index.read_bytes())
    digest = entries["cells"][0]["manifest_sha256"]
    for entry in entries["cells"][2:]:
        path = index.parent / entry["result"]
        result = json.loads(path.read_bytes())
        result["manifest_sha256"] = entry["manifest_sha256"] = digest
        path.write_text(json.dumps(result))
        entry["result_sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
    index.write_text(json.dumps(entries))
    shutil.rmtree(bundle / "summary")
    summarize([index], bundle / "summary")
    with pytest.raises(CommandError, match="reused episode manifest"):
        publish(bundle, owner)
    assert not BenchmarkReport.objects.exists()


@pytest.mark.parametrize(
    "fault",
    [
        "checksum",
        "duplicate",
        "cells.csv",
        "paired.csv",
        "result",
        "version",
        "design_sha256",
        "manifest_sha256",
        "seed",
        "scope",
        "paired",
        "extra_field",
        "null_digest",
    ],
)
def test_fail_closed(bundle, owner, fault):
    path = bundle / "summary/summary.json"
    data = json.loads(path.read_bytes())
    if fault == "duplicate":
        data["cells"].append(data["cells"][0])
    elif fault == "cells.csv":
        path.with_name(fault).unlink()
    elif fault == "paired.csv":
        path.with_name(fault).write_text("invalid")
    elif fault == "result":
        next((bundle / "runs").rglob("result.json")).write_text("{}")
    elif fault == "null_digest":
        index = bundle / "runs/run-index.json"
        entries = json.loads(index.read_bytes())
        entries["cells"][0]["result_sha256"] = None
        index.write_text(json.dumps(entries))
    elif fault == "version":
        data["version"] = 2
    elif fault == "paired":
        data["paired"].pop()
    elif fault != "checksum":
        data["cells"][0][fault] = "0" * 64
    path.write_text(json.dumps(data))
    with pytest.raises(CommandError):
        publish(bundle, owner, checksum="0" * 64 if fault == "checksum" else None)
    assert client_for(owner).get(BASE).json() == []


def v2_fixture(bundle):
    path = bundle / "summary/summary.json"
    summary = json.loads(path.read_bytes())
    row = summary["cells"][0]
    subgroup = {
        "episode": row["episode"],
        "policy": row["policy"],
        "ablation": None,
        "source": "simulated",
        "attribute": "gender",
        "group": "unknown",
        "n": 0,
        "metric": "recall",
        "champion": None,
        "candidate": None,
        "status": "missing_group",
        "small_n_threshold": None,
        "threshold_source": None,
    }
    ablation = {
        "model": row["model"],
        "scenario": row["scenario"],
        "variant": row["variant"],
        "ablation": "no-audit",
        "source": "simulated",
        "metric": "primary",
        "paired_seeds": [],
        "full": None,
        "ablated": None,
        "difference": None,
        "status": "unavailable",
    }
    summary.update(
        version=2,
        subgroups=[
            subgroup,
            {
                **subgroup,
                "attribute": "medical_specialty",
                "n": 2,
                "status": "insufficient_data",
                "small_n_threshold": 5,
                "threshold_source": "simulated",
            },
        ],
        ablations=[ablation],
    )
    path.write_text(json.dumps(summary))
    return path, summary


def test_v2_sealed_extensions_and_v1_roundtrip(bundle, owner):
    first = publish(bundle, owner)
    _, summary = v2_fixture(bundle)
    with pytest.raises(CommandError, match="Checksum mismatch"):
        publish(bundle, owner, checksum="0" * 64)
    second = publish(bundle, owner)
    client = client_for(owner)
    old = client.get(f"{BASE}{first}/results/").json()
    assert "ablations" not in old and old["benchmark"]["schema_version"] == 1
    url = f"{BASE}{second}/results/"
    results = client.get(url).json()
    assert results["benchmark"]["schema_version"] == 2
    assert results["ablations"] == summary["ablations"]
    assert results["cells"][0]["subgroups"] == summary["subgroups"]
    assert results["cells"][0]["candidate"] is None
    assert results["cells"][0]["source"] == "simulated"
    assert client.get(url, {"policy": "B0"}).json()["ablations"] == []
    owner.user_permissions.clear()
    assert client_for(type(owner).objects.get(pk=owner.pk)).get(url).status_code == 403


@pytest.mark.parametrize("fault", ["schema", "pair", "score", "threshold", "private", "candidate"])
def test_v2_rejects_unsealed_data(bundle, owner, fault):
    path, data = v2_fixture(bundle)
    if fault == "schema":
        data["version"] = 3
    if fault == "pair":
        data["ablations"][0].update(difference=0)
    if fault == "score":
        data["subgroups"][0].update(champion=1)
    if fault == "threshold":
        data["subgroups"][1].update(threshold_source=None)
    if fault == "private":
        data["subgroups"][1].update(labels=[])
    if fault == "candidate":
        data["candidates"] = [
            {"episode": data["cells"][0]["episode"], "policy": "B0", "ablation": None, "source": "executed"}
        ]
    path.write_text(json.dumps(data))
    with pytest.raises(CommandError):
        publish(bundle, owner)
    assert not BenchmarkReport.objects.exists()


def test_simulated_v2_promotion_and_tampered_recovery(bundle, owner):
    """Synthetic sealed result. No live CT or private labels are used."""
    from replay.demo.protocol import load
    from replay.rq1.recovery import summarize_candidate
    from replay.rq1.report import detection, summarize

    _, design, lock = load()
    index = bundle / "runs/run-index.json"
    entry = json.loads(index.read_bytes())["cells"][1]
    path = index.parent / entry["result"]
    result = json.loads(path.read_bytes())
    entry.update(episode="baf-mlp/1701/S3/age", scope="pilot")
    result.update(episode=entry["episode"], scope="pilot", scenario="S3", variant="age")
    truth = result["evaluation"]["windows"]
    for window in truth:
        window.update(harm=True, error=0.5)
    size = lock["models"]["baf-mlp"]["window_size"]
    for i, window in enumerate(result["evidence"]):
        window.update(start=i * size, end=(i + 1) * size, full=True)
    tick = result["evidence"][1]["end"]
    result["decisions"] = [
        {"action": "TRIGGER", "window": 1, "tick": result["evidence"][0]["end"]},
        {
            "action": "READY_FOR_RETRAIN",
            "window": 1,
            "tick": tick,
            "support": {"train": {"rows": 500, "positives": 12}, "gate": {"rows": 900, "positives": 14}},
        },
    ]
    result["metrics"] = detection(truth, result["evidence"], result["decisions"])
    path.write_text(json.dumps(result))
    entry["result_sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
    index.write_text(json.dumps({"version": 1, "cells": [entry]}))
    shutil.rmtree(bundle / "summary")
    summary = summarize([index], bundle / "summary")
    champion = dict(primary=0.5, recall=0.5, fnr=0.5, brier=0.2)
    scored = {"champion": champion, "candidate": {**champion, "primary": 0.52}}
    candidate = {
        **{k: result[k] for k in ("episode", "policy", "ablation", "manifest_sha256")},
        "source": "offline_candidate",
        "version": "simulated",
        "measured_at": "2026-12-15T00:00:00Z",
        "gate": {"status": "scored", "gate": scored, "historical_holdout": scored},
        "reference_error": 0.1,
        "threshold": 0.5,
        "train_tick": tick,
        "verdict_tick": tick,
        "promote_tick": tick,
        "wall_times": [],
        "future": [{"ordinal": w["ordinal"], "error": 0.1} for w in truth[2:]],
    }
    candidate["summary"] = summarize_candidate(result, candidate, lock, design)
    summary.update(version=2, candidates=[candidate], ablations=[], subgroups=[])
    report_path = bundle / "summary/summary.json"
    report_path.write_text(json.dumps(summary))
    report = publish(bundle, owner, source="pilot")
    response = client_for(owner).get(f"{BASE}{report}/results/").json()
    [rate] = response["gate_rates"]
    assert rate["rejection_rate"] == 0 and rate["total"] == 1
    [row] = response["cells"]
    assert row["candidate"]["delta"] == pytest.approx(0.02)
    [segment] = row["candidate"]["recovery"]["segments"]
    assert segment["status"] == "recovered_after_update" and segment["recovery"] == 4
    candidate["summary"]["recovery"]["recovered"] = 0
    report_path.write_text(json.dumps(summary))
    with pytest.raises(CommandError, match="Candidate summary"):
        publish(bundle, owner, source="pilot")


def test_single_pair_uses_both_sealed_arms(bundle):
    from apps.experiments.extensions import ablation_rows
    from replay.rq1.contracts import design_and_lock

    design, _ = design_and_lock()
    _, summary = v2_fixture(bundle)
    [row] = summary["ablations"]
    baseline = next(c for c in summary["cells"] if c["policy"] == "B4")
    modified = {**baseline, "ablation": row["ablation"], "primary": 0.2}
    row.update(
        paired_seeds=[baseline["seed"]],
        status="partial",
        full=baseline["primary"],
        ablated=0.2,
        difference=baseline["primary"] - 0.2,
    )
    [pair] = ablation_rows([baseline, modified], [row], "fixture", design)
    assert pair["difference"] == row["difference"]
    row["difference"] = -1
    with pytest.raises(ValueError, match="paired seeds"):
        list(ablation_rows([baseline, modified], [row], "fixture", design))

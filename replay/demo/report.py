"""Immutable evidence, with separate content and observation digests."""

import getpass
import json
import subprocess

from replay.pilot_data import json_digest, write_json
from replay.rq1.contracts import ROOT

from .infrastructure import CATALOGS, SERVICES
from .protocol import require, utc


def git(*args):
    return subprocess.run(
        ["git", *args], cwd=ROOT.parent, capture_output=True, text=True, check=True
    ).stdout.strip()


def seal(path, payload):
    result = {**payload, "sha256": json_digest(payload)}
    write_json(path, result)
    return result


def read_sealed(path):
    result = json.loads(path.read_bytes())
    digest = result.pop("sha256")
    require(json_digest(result) == digest, "Evidence digest mismatch")
    return {**result, "sha256": digest}


def capture(path, kind, protocol, checks):
    path.mkdir(exist_ok=True, parents=True)
    return seal(
        path / (kind + ".json"),
        {
            "version": 1,
            "source": kind,
            "environment": "local" if kind == "inventory" else "aws-k3s",
            "created_at": utc(),
            "operator": getpass.getuser(),
            "git_sha": git("rev-parse", "HEAD"),
            "dirty": bool(git("status", "--porcelain")),
            "protocol_sha256": json_digest(protocol),
            "seed": protocol["pilot_seed"],
            "models": ["baf-mlp", "diabetes-logreg"],
            "checks": checks,
        },
    )


def readiness(rows, protocol):
    def passed(*keys):
        return all(rows.get(k, {}).get("status") == "PASS" for k in keys)

    def model_ready(model):
        keys = [
            k
            for k in rows
            if k.startswith(model + "/") and not k.startswith(model + "/1701/")
        ]
        return passed(
            "pilot-lock",
            model + "/snapshot",
            model + "/index",
            model + "/recipe_id",
            model + "/provenance",
            model + "/split",
            model + "/1701/S0/base",
            *keys,
        )

    core = [
        k
        for k in rows
        if k.startswith(
            (
                "argo/",
                "deployment/",
                "queue/",
                "image/",
                "events/",
                "template/",
                "node/",
                "settings/",
            )
        )
        and k.split("/", 1)[1] not in CATALOGS
    ]
    return {
        "pilot_import_ready": passed(
            "pilot-lock", "pilot-summary", "baf-mlp/index", "diabetes-logreg/index"
        ),
        "diabetes_demo_inputs_ready": model_ready("diabetes-logreg"),
        "baf_demo_inputs_ready": model_ready("baf-mlp"),
        "k3s_core_ready": passed(
            "experiments/migrations",
            "argo/mlops-paas-system",
            "karpenter/controller",
            "karpenter/training-cpu",
            "karpenter/mlops-paas-training-cpu",
            "nodes/metrics",
            "resources/quotas",
            *("deployment/" + n for n in SERVICES),
            *core,
        )
        and any(k.startswith("node/") for k in rows),
        "replay_runtime_ready": passed(
            "runtime/access", *("settings/" + k for k in CATALOGS)
        ),
        "rq1_matrix_ready": passed("benchmark/official-matrix"),
        "rq2_protocol_ready": True,
        "paid_execution_allowed": bool(
            protocol["operations"]["aws_budget_usd"] and passed("operations/approval")
        ),
    }


def assemble(directory, protocol):
    sources = [
        read_sealed(directory / (kind + ".json"))
        for kind in ("inventory", "infrastructure")
    ]
    inv, infra = sources
    require(
        inv["source"] == "inventory"
        and infra["source"] == "infrastructure"
        and inv["git_sha"] == infra["git_sha"]
        and inv["protocol_sha256"] == infra["protocol_sha256"] == json_digest(protocol),
        "Incompatible observations",
    )
    checks = inv["checks"] | infra["checks"]
    return {
        "version": 1,
        "protocol": protocol,
        "protocol_sha256": json_digest(protocol),
        "git_sha": inv["git_sha"],
        "dirty": any(s["dirty"] for s in sources),
        "source_digests": {s["source"]: s["sha256"] for s in sources},
        "input_sha256": json_digest({"protocol": protocol, "inventory": inv["checks"]}),
        "readiness": readiness(checks, protocol),
        "checks": checks,
    }


def report(directory, protocol):
    content = assemble(directory, protocol)
    manifest = seal(directory / "manifest.json", {"created_at": utc(), **content})
    lines = [
        "# RQ1 / RQ2 preflight",
        "",
        f"UTC {manifest['created_at']} · Git `{manifest['git_sha']}` · Dirty {manifest['dirty']}",
        "",
        f"Manifest `{manifest['sha256']}`",
        "",
        f"Inputs `{manifest['input_sha256']}`",
        "",
        "| Objective | Ready |",
        "|---|---|",
    ]
    for key, value in content["readiness"].items():
        lines.append(f"| {key} | {value} |")
    lines += ["", "| Check | Status | Evidence |", "|---|---|---|"]
    for key, value in sorted(content["checks"].items()):
        detail = json.dumps(
            value.get("reason", value.get("detail")), ensure_ascii=False
        ).replace("|", "&#124;")
        lines.append(f"| {key} | {value['status']} | `{detail}` |")
    with (directory / "report.md").open("x", encoding="utf8") as f:
        f.write("\n".join(lines) + "\n")
    return manifest


def verify(path, protocol):
    manifest = read_sealed(path)
    expected = assemble(path.parent, protocol)
    require(
        all(manifest[k] == v for k, v in expected.items()),
        "Manifest differs from evidence",
    )
    return manifest


def review_count(directory, digest):
    reviewers = set()
    for path in (directory / "reviews").glob("*.json"):
        review = read_sealed(path)
        reviewer = review["reviewer"].strip().casefold()
        require(
            reviewer
            and review["manifest_sha256"] == digest
            and review["result"] == "verified_inputs"
            and path.stem == json_digest(reviewer),
            "Review does not match manifest or reviewer",
        )
        reviewers.add(reviewer)
    return len(reviewers)

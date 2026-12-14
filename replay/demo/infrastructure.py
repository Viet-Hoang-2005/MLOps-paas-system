"""Read-only collectors. Only selected fields enter reports, never command output."""

import json
import re
import shlex
import subprocess

CORE = "mlops-paas-core"
PREFIX = "mlops-paas-"
SERVICES = (
    "control-plane",
    "celery-worker",
    "celery-health-worker",
    "celery-beat",
    "consumer",
    "model-server",
    "web",
)
TEMPLATES = (
    "evaluation-gate",
    "evidently",
    "job-reconcile",
    "job-submit",
    "job-tombstone",
    "model-packager",
    "model-server-deploy",
    "training-pipeline",
)
CATALOGS = (
    "CT_CONFIGURATION_CATALOG",
    "RQ1_REPLAY_CATALOG",
    "RQ1_REPLAY_EVALUATOR_URL",
    "RQ1_REPLAY_EVALUATOR_KEY",
)

# Fixed code runs in API. No configuration values containing credentials are printed.
PROBE = """import django,json
django.setup()
from django.conf import settings as s
from django.db import connection
with connection.cursor() as c:
    c.execute("SELECT name FROM django_migrations WHERE app='experiments' ORDER BY name")
    migrations=[r[0] for r in c.fetchall()]
result={k:bool(getattr(s,k,False)) for k in ("CT_ENABLED","TRAINING_EXECUTION_WATCH_ENABLED","DRIFT_EXECUTION_WATCH_ENABLED","ARGO_RECONCILE_WEBHOOK_URL","CT_CONFIGURATION_CATALOG","RQ1_REPLAY_CATALOG","RQ1_REPLAY_EVALUATOR_URL","RQ1_REPLAY_EVALUATOR_KEY")}
result.update(argo=s.CT_GATE_BACKEND=="argo",scanner="job-execution-scan" in s.CELERY_BEAT_SCHEDULE,migrations=migrations)
print(json.dumps(result))"""

QUERIES = {
    "apps": "get applications.argoproj.io -n argocd",
    "deploy": f"get deployment -n {CORE}",
    "pods": f"get pods -n {CORE}",
    "events": "get eventsources,sensors,eventbus -n argo-events",
    "templates": "get workflowtemplates -n mlops-paas-execution",
    "runtime": "get clustertrainingruntimes",
    "capacity": "get nodepools,ec2nodeclasses,nodeclaims",
    "controller": "get deployments -n karpenter",
    "nodes": "get nodes",
    "usage": "get nodes.metrics.k8s.io",
    "quota": "get resourcequota -A",
    "history": "get events -A --field-selector involvedObject.kind=NodeClaim",
}


def execute(cmd, stdin=None):
    try:
        p = subprocess.run(
            cmd, input=stdin, capture_output=True, timeout=120, check=False
        )
        return p.stdout if p.returncode == 0 else b""
    except (OSError, subprocess.TimeoutExpired):
        return b""


def collect(args):
    commands = {k: v.split() + ["-o", "json"] for k, v in QUERIES.items()}
    commands["settings"] = [
        "exec",
        "-n",
        CORE,
        "deployment/mlops-paas-control-plane",
        "--",
        "python",
        "-c",
        PROBE,
    ]
    if args.ssh_host:
        script = ""
        for key, command in commands.items():
            script += f"printf '\\n---{key}\\n'\nsudo -n k3s kubectl {shlex.join(command)} || true\n"
        cmd = [
            "ssh",
            "-o",
            "BatchMode=yes",
            "-o",
            "StrictHostKeyChecking=yes",
            "-o",
            "ConnectTimeout=8",
        ]
        if args.ssh_key:
            cmd += ["-i", str(args.ssh_key.expanduser())]
        output = execute(cmd + ["--", args.ssh_host, "sh -s"], script.encode())
        raw = dict(
            chunk.split(b"\n", 1)
            for chunk in output.split(b"\n---")[1:]
            if b"\n" in chunk
        )
    else:
        raw = {
            k.encode(): execute(["kubectl", "--kubeconfig", str(args.kubeconfig), *v])
            for k, v in commands.items()
        }
    result = {}
    for key in commands:
        try:
            data = raw.get(key.encode(), b"").strip()
            obj = json.loads(data.splitlines()[-1] if key == "settings" else data)
            result[key] = obj if key == "settings" else obj["items"]
        except (ValueError, IndexError, KeyError, TypeError):
            continue
    return result


def ready(obj, condition="Ready"):
    return any(
        c["type"] == condition and c["status"] == "True"
        for c in obj.get("status", {}).get("conditions", [])
    )


def images(obj):
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k == "image" and isinstance(v, str) and "/mlops-paas/" in v:
                yield v
            else:
                yield from images(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from images(v)


def assess(data):
    rows = {}

    def record(name, ok, detail=None):
        rows[name] = {
            "status": "UNVERIFIED" if ok is None else "PASS" if ok else "FAIL",
            "detail": detail,
        }

    def named(key):
        return {x["metadata"]["name"]: x for x in data.get(key, [])}

    apps = named("apps")
    expected = {
        "mlops-paas-system",
        *(
            "mlops-prod-workload-" + n
            for n in ("control-plane", "consumer", "web", "model-server")
        ),
    }
    for name in sorted(expected | apps.keys()):
        status = apps.get(name, {}).get("status", {})
        sync = status.get("sync", {})
        health = status.get("health", {}).get("status")
        record(
            "argo/" + name,
            None
            if "apps" not in data
            else sync.get("status") == "Synced" and health == "Healthy",
            [sync.get("status"), health, sync.get("revision")],
        )
    pods = named("pods")
    deployments = named("deploy")
    for service in SERVICES:
        name = PREFIX + service
        dep = deployments.get(name, {})
        count = dep.get("spec", {}).get("replicas", 0)
        current = dep.get("status", {}).get("readyReplicas", 0)
        containers = (
            dep.get("spec", {})
            .get("template", {})
            .get("spec", {})
            .get("containers", [])
        )
        resource = {c["name"]: c.get("resources", {}) for c in containers}
        record(
            "deployment/" + service,
            None
            if "deploy" not in data
            else current == count > 0 and dep["status"].get("updatedReplicas") == count,
            {"ready": current, "desired": count, "resources": resource},
        )
        for c in containers:
            statuses = [
                s
                for p in pods.values()
                if p["metadata"]["name"].rsplit("-", 2)[0] == name and ready(p)
                for s in p["status"].get("containerStatuses", [])
                if s["name"] == c["name"]
            ]
            ids = sorted(
                {
                    m[0]
                    for s in statuses
                    if (m := re.search("sha256:[a-f0-9]{64}", s.get("imageID", "")))
                }
            )
            record(
                "image/" + service + "/" + c["name"],
                len(ids) == 1
                if statuses
                and len(statuses) == count
                and all(
                    re.search("sha256:[a-f0-9]{64}", s.get("imageID", ""))
                    for s in statuses
                )
                else None,
                {"reference": c["image"], "digests": ids},
            )
        queue = {
            "celery-worker": "celery",
            "celery-health-worker": "runtime-health",
        }.get(service)
        if queue:
            record(
                "queue/" + queue,
                any(queue in c.get("args", []) for c in containers) if dep else None,
                "configured",
            )
    for name in ("model-sensor", "webhook-eventsource", "default"):
        item = named("events").get(name)
        record("events/" + name, ready(item, "Deployed") if item else None)
    for name in TEMPLATES:
        record(
            "template/" + name,
            PREFIX + name + "-template" in named("templates")
            if "templates" in data
            else None,
        )
    refs = set(images(data.get("templates", []))) | set(images(data.get("runtime", [])))
    for service in (
        "training-runner",
        "model-packager",
        "evidently",
        "evaluation-gate",
    ):
        matches = sorted(
            r
            for r in refs
            if "/" + PREFIX + service + ":" in r or "/" + PREFIX + service + "@" in r
        )
        record(
            "workflow-image/" + service,
            True if matches and all("@sha256:" in r for r in matches) else None,
            matches,
        )
    settings = data.get("settings", {})
    for key in (
        "CT_ENABLED",
        "TRAINING_EXECUTION_WATCH_ENABLED",
        "DRIFT_EXECUTION_WATCH_ENABLED",
        "ARGO_RECONCILE_WEBHOOK_URL",
        "argo",
        "scanner",
        *CATALOGS,
    ):
        record("settings/" + key, settings.get(key))
        if key in CATALOGS and settings.get(key) is False:
            rows["settings/" + key]["status"] = "MISSING"
    migrations = settings.get("migrations")
    record(
        "experiments/migrations",
        {"0001_initial", "0002_replaysession"} <= set(migrations)
        if migrations is not None
        else None,
        migrations,
    )
    record(
        "karpenter/controller",
        any(ready(d, "Available") for d in data["controller"])
        if "controller" in data
        else None,
    )
    capacity = named("capacity")
    for pool in ("training-cpu", "training-gpu"):
        for name in (pool, PREFIX + pool):
            item = capacity.get(name)
            record("karpenter/" + name, ready(item) if item else None)
    claims = [
        {"name": n, "ready": ready(o), "created": o["metadata"]["creationTimestamp"]}
        for n, o in capacity.items()
        if o["kind"] == "NodeClaim"
    ]
    history = sorted(
        (
            e.get("lastTimestamp") or e["metadata"]["creationTimestamp"],
            e["involvedObject"]["name"],
            e["reason"],
        )
        for e in data.get("history", [])
    )
    record(
        "karpenter/claims",
        True if "capacity" in data else None,
        {"active": claims, "recent_events": history[-10:]},
    )
    for name, obj in named("nodes").items():
        pressure = ready(obj, "MemoryPressure")
        record(
            "node/" + name,
            ready(obj) and not pressure,
            {
                "memory_pressure": pressure,
                "allocatable": obj["status"]["allocatable"],
                "usage": named("usage").get(name, {}).get("usage"),
            },
        )
    record("nodes/metrics", True if data.get("usage") else None)
    record(
        "resources/quotas",
        True if data.get("quota") else None,
        {
            item["metadata"]["namespace"] + "/" + item["metadata"]["name"]: item[
                "status"
            ]
            for item in data.get("quota", [])
        },
    )
    record(
        "runtime/access",
        None,
        "Catalog mounts and evaluator access require an end-to-end check",
    )
    return rows


def infrastructure(args):
    rows = assess(collect(args))
    for key, row in rows.items():
        if not key.startswith("workflow-image/") or len(row["detail"]) != 1:
            continue
        ref = row["detail"][0]
        match = re.fullmatch(
            r"registry\.mlops-nids-nt114\.id\.vn/mlops-paas/(mlops-paas-[a-z-]+):([a-f0-9]{40})",
            ref,
        )
        if match:
            repo, tag = match.groups()
            url = f"https://registry.mlops-nids-nt114.id.vn/api/v2.0/projects/mlops-paas/repositories/{repo}/artifacts/{tag}"
            raw = execute(["curl", "-q", "--fail", "--silent", "--max-time", "6", url])
            try:
                digest = json.loads(raw)["digest"]
            except (ValueError, KeyError, TypeError):
                continue
            if isinstance(digest, str) and re.fullmatch(r"sha256:[0-9a-f]{64}", digest):
                row.update(
                    status="PASS", detail={"reference": ref, "registry_digest": digest}
                )
    for code in ("L-1216C47A", "L-34B43A08", "L-DB2E81BA", "L-3819A6DF"):
        raw = execute(
            [
                "aws",
                "service-quotas",
                "get-service-quota",
                "--region",
                args.region,
                "--service-code",
                "ec2",
                "--quota-code",
                code,
                "--query",
                "Quota.Value",
                "--output",
                "json",
                "--no-cli-pager",
            ]
        )
        try:
            quota = float(raw)
        except ValueError:
            quota = None
        rows["aws/" + code] = {
            "status": "UNVERIFIED"
            if quota is None
            else "PASS"
            if quota > 0
            else "WARN",
            "detail": {"region": args.region, "vcpus": quota},
        }
    return rows

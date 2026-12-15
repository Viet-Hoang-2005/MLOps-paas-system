"""Read-only audit of a deleted Project on the local encantado Docker stack.

Exit 0 means clean, 1 means leftovers, and 2 means a store was unreadable.
Pass child UUIDs captured before deletion with repeated --id flags.
"""

import argparse
from collections import Counter
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import subprocess
from uuid import UUID

from run_acceptance import local_docker

S3_CHECK = """
import json
from urllib.parse import urlsplit
from django.conf import settings
from infrastructure.storage import S3Storage
from infrastructure.storage.paths import project_prefix, preview_staging_prefix

if urlsplit(settings.AWS_S3_ENDPOINT_URL or "").hostname not in {"minio", "localhost", "127.0.0.1"}:
    raise RuntimeError("Expected local MinIO")
tenant, project, ids = %r
storage = S3Storage()
prefixes = (project_prefix(tenant, project) + "/", preview_staging_prefix(tenant, project))
counts = {}
for page in storage.client.get_paginator("list_objects_v2").paginate(Bucket=storage.bucket):
    for obj in page.get("Contents", ()):
        key = obj["Key"]
        match = next((prefix for prefix in prefixes if key.startswith(prefix)), None)
        if match is None and any(value in key for value in ids):
            match = key.split("/", 1)[0] + "/"
        if match:
            counts[match] = counts.get(match, 0) + 1
print(json.dumps([f"{prefix}: {n} object(s)" for prefix, n in sorted(counts.items())]))
"""


NULL = chr(92) + "N"  # PostgreSQL COPY text format


def docker_output(*args):
    return subprocess.run(
        ["docker", *args], check=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        text=True, encoding="utf-8", timeout=60,
    ).stdout


def copy_counts(lines, ids, staging_prefix=None):
    """Count matches in data rows without writing row contents to disk."""
    found = Counter()
    retained = Counter()
    audit = Counter()
    released = Counter()
    now = datetime.now(timezone.utc)
    table = None
    for line in lines:
        if line.startswith("COPY "):
            table = line.split(" ", 2)[1]
            columns = line.split("(", 1)[1].split(")", 1)[0].split(", ")
        elif line.startswith("\\."):
            table = None
        elif table and any(value in line for value in ids):
            if staging_prefix and table.rsplit(".", 1)[-1] == "catalog_datasetstagingcleanup":
                row = dict(zip(columns, line.rstrip("\n").split("\t"), strict=True))
                expiry = datetime.fromisoformat(row["expires_at"])
                if (row["dataset_id"] == r"\N" and now < expiry <= now + timedelta(minutes=30)
                        and row["key"].startswith(staging_prefix) and row["key"].endswith("/staging.csv")):
                    retained[table] += 1
                    continue
            # Project deletion detaches training-job audit rows and keeps released capacity reservations by design.
            name = table.rsplit(".", 1)[-1]
            if name in {"observability_lifecycleevent", "training_localtrainingreservation"}:
                row = dict(zip(columns, line.rstrip(chr(10)).split(chr(9)), strict=True))
                if (name == "observability_lifecycleevent" and row["aggregate_type"] == "training_job"
                        and row["project_id"] == NULL):
                    audit[table] += 1
                    continue
                if name == "training_localtrainingreservation" and row["active"] == "f":
                    released[table] += 1
                    continue
            found[table] += 1
    return (
        [f"{name}: {count} row(s)" for name, count in sorted(found.items())],
        [f"{name}: {count} temporary late-upload cleanup receipt(s)" for name, count in sorted(retained.items())]
        + [f"{name}: {count} detached training-job audit row(s)" for name, count in sorted(audit.items())]
        + [f"{name}: {count} released training reservation(s)" for name, count in sorted(released.items())],
    )


def postgres_leftovers(ids, staging_prefix):
    command = [
        "docker", "exec", "encantado-postgres-1", "sh", "-c",
        'exec pg_dump --data-only --lock-wait-timeout=5s -U "$POSTGRES_USER" -d "$POSTGRES_DB"',
    ]
    with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          text=True, encoding="utf-8", errors="replace") as dump:
        found = copy_counts(dump.stdout, ids, staging_prefix)
        if dump.wait():
            raise RuntimeError("Postgres pg_dump failed")
    return found


def s3_leftovers(tenant, project, ids):
    code = S3_CHECK % ((tenant, project, ids),)
    output = docker_output("exec", "encantado-control-plane-1", "python", "manage.py", "shell", "-c", code)
    return json.loads(output.splitlines()[-1])


def docker_matches(command, format_string, ids):
    lines = docker_output(*command, "--format", format_string).splitlines()
    return sorted({line.split("|", 1)[0] for line in lines if any(value in line for value in ids)})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True, type=UUID)
    parser.add_argument("--tenant", required=True)
    parser.add_argument("--id", action="append", type=UUID, default=[])
    parser.add_argument("--json", type=Path)
    args = parser.parse_args()
    project, tenant = str(args.project), args.tenant
    if not tenant.startswith("T-"):
        parser.error("tenant must be T- followed by its UUID")
    try:
        UUID(tenant[2:])
    except ValueError:
        parser.error("tenant must be T- followed by its UUID")
    local_docker()
    ids = [project, *map(str, args.id)]
    needles = [*ids, *(value.replace("-", "") for value in ids)]
    checks = {
        "minio_s3": lambda: s3_leftovers(tenant, project, needles),
        "registry_images": lambda: docker_matches(["images"], "{{.Repository}}:{{.Tag}}", needles),
        "runtime_containers": lambda: docker_matches(["ps", "-a"], "{{.Names}}|{{.Labels}}|{{.Image}}", needles),
    }
    report = {"project": project, "stores": {}, "unreadable": [], "retained": []}
    try:
        report["stores"]["postgres"], report["retained"] = postgres_leftovers(
            needles, f"users/{tenant}/models/{project}/datasets/"
        )
    except (OSError, RuntimeError, ValueError, KeyError, IndexError, subprocess.SubprocessError):
        report["unreadable"].append("postgres")
    for store, check in checks.items():
        try:
            report["stores"][store] = check()
        except (OSError, RuntimeError, ValueError, IndexError, subprocess.SubprocessError):
            report["unreadable"].append(store)
    body = json.dumps(report, indent=2)
    if args.json:
        args.json.write_text(body + "\n", encoding="utf-8")
    print(body)
    return 2 if report["unreadable"] else int(any(report["stores"].values()))


if __name__ == "__main__":
    raise SystemExit(main())

"""Run the browser acceptance suite against the existing local encantado stack."""

from datetime import datetime, timezone
from http.client import RemoteDisconnected
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from time import monotonic, sleep
from urllib.error import URLError
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[2]
INTEGRATION_REF = "refs/remotes/origin/integration/self-service"
LOCAL_SETTINGS = """
from urllib.parse import urlsplit
from django.conf import settings

if (settings.EXECUTION_BACKEND != "docker"
    or settings.DATABASES["default"]["HOST"] != "postgres"
    or urlsplit(settings.AWS_S3_ENDPOINT_URL or "").hostname != "minio"):
    raise SystemExit("Expected Docker execution, Compose Postgres and local MinIO")
"""


def output(*args, cwd=ROOT):
    return subprocess.check_output(args, cwd=cwd, text=True, encoding="utf-8").strip()


def local_docker():
    # Docker context overrides must not send the audit to a remote daemon.
    endpoint = os.environ.get("DOCKER_HOST") if not os.environ.get("DOCKER_CONTEXT") else None
    if not endpoint:
        endpoint = json.loads(output("docker", "context", "inspect"))[0]["Endpoints"]["docker"]["Host"]
    if not endpoint.startswith(("npipe://", "unix://")):
        raise RuntimeError("Acceptance requires a local Docker socket")


def verify_source(target):
    local_docker()
    services = ("control-plane", "celery-worker", "celery-beat", "model-server")
    for service in services:
        name = f"encantado-{service}-1"
        container = json.loads(output("docker", "inspect", name))[0]
        if not container["State"]["Running"] or container["Config"]["Labels"].get("com.docker.compose.project") != "encantado":
            raise RuntimeError(f"{name} is not running in the encantado stack")
        app = Path(next(mount["Source"] for mount in container["Mounts"]
                        if mount["Destination"] == "/app" and mount["Type"] == "bind"))
        if output("git", "rev-parse", "HEAD", cwd=app) != target or output(
            "git", "status", "--porcelain", "--untracked-files=no", "--", ".", cwd=app
        ):
            raise RuntimeError(f"{name} source must be at {target[:12]} with no tracked app edits")
        if service in {"control-plane", "celery-worker"}:
            subprocess.run(
                ["docker", "exec", "-i", name, "python", "manage.py", "shell", "--verbosity", "0"],
                input=LOCAL_SETTINGS, text=True, check=True, timeout=30,
            )


def rows(suites):
    for suite in suites:
        for spec in suite.get("specs", []):
            for test in spec["tests"]:
                result = test["results"][-1] if test["results"] else {}
                status = "pending" if test["status"] == "skipped" else result.get("status", "not run")
                yield f"- **{status}** — {spec['title']}"
                pending = [item["description"] for item in test.get("annotations", []) if item["type"] == "pending"]
                pending_steps = {item.split(" ", 1)[0] for item in pending}
                for step in result.get("steps", []):
                    number = step["title"].split(".", 1)[0]
                    outcome = ("failed" if step.get("error") else
                               "pending" if number in pending_steps else "completed")
                    yield f"  - **{outcome}** — {step['title']}"
                for description in pending:
                    yield f"  - **pending** — {description}"
        yield from rows(suite.get("suites", []))


def wait_for_control_plane():
    deadline = monotonic() + 45
    while monotonic() < deadline:
        try:
            with urlopen("http://127.0.0.1:8000/health/ready", timeout=3) as response:
                if response.status == 200:
                    return
        except (URLError, TimeoutError, RemoteDisconnected):
            pass
        sleep(1)
    raise RuntimeError("The local Control Plane readiness endpoint did not return HTTP 200")


def main():
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S.%fZ")
    output_dir = ROOT / "data" / "acceptance" / stamp
    output_dir.mkdir(parents=True)
    report = output_dir.parent / f"{stamp}.md"
    lines = ["# Self-service Docker acceptance", ""]
    code = 2
    try:
        output("git", "fetch", "--quiet", "origin", "integration/self-service")
        target = output("git", "rev-parse", INTEGRATION_REF)
        harness = output("git", "rev-parse", "HEAD")
        dirty = output("git", "status", "--porcelain", "--", "scripts/acceptance", "web/acceptance",
                       "web/playwright.acceptance.config.ts", "web/tsconfig.playwright.json")
        suffix = " (local edits)" if dirty else ""
        lines += [f"- Integration revision `{target}`", f"- Harness revision `{harness}`{suffix}", ""]
        if subprocess.run(["git", "diff", "--quiet", target, "--", "web/src", "web/package.json",
                           "web/pnpm-lock.yaml", "web/vite.config.ts", "models/bank-marketing-hgb"],
                          cwd=ROOT).returncode:
            raise RuntimeError("Web source or M0 fixtures differ from integration head. Rebase the harness and retry.")
        verify_source(target)
        wait_for_control_plane()
        pnpm = shutil.which("pnpm.cmd" if os.name == "nt" else "pnpm")
        if not pnpm:
            raise RuntimeError("pnpm is required to run Playwright")
        env = {
            **os.environ, "ACCEPTANCE_OUTPUT": str(output_dir), "ACCEPTANCE_PYTHON": sys.executable,
            "VITE_API_BASE_URL": "http://localhost:8000/api", "VITE_CONTROL_PLANE_API_BASE_URL": "http://localhost:8000/api",
        }
        code = subprocess.run([pnpm, "exec", "playwright", "test", "-c", "playwright.acceptance.config.ts"],
                              cwd=ROOT / "web", env=env).returncode
        result = output_dir / "playwright.json"
        if result.exists():
            lines.extend(rows(json.loads(result.read_text(encoding="utf-8"))["suites"]))
        else:
            lines.append("- Playwright exited before writing its test results.")
        for audit in sorted(output_dir.glob("cascade-*.json")):
            details = json.loads(audit.read_text(encoding="utf-8"))
            leftover = sum(len(items) for items in details["stores"].values())
            lines.append(f"- [{audit.stem}]({stamp}/{audit.name}) — {leftover} matching records or groups, "
                         f"{len(details['unreadable'])} unreadable stores")
    except (OSError, RuntimeError, subprocess.SubprocessError, ValueError, StopIteration) as exc:
        code = 2
        lines.append(f"- Blocked — {exc}")
    finally:
        lines += ["", f"Exit code `{code}`."]
        report.write_text("\n".join(lines) + "\n", encoding="utf-8")
        print(f"Report: {report.relative_to(ROOT)}")
    return code


if __name__ == "__main__":
    raise SystemExit(main())

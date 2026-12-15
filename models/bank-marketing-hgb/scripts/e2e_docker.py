"""Prove the Bank Marketing model end to end on the local Docker stack, through the public API only.

Create Project, upload the artifact set, build, deploy, then predict on the Version route and the Champion alias
and compare every fixed row with fixtures/expected_scores.json. Standard library only. The password is read
from a file so it never appears in a command line.

    python models/bank-marketing-hgb/scripts/e2e_docker.py --email you@example.test --password-file pw.txt \
        --name "Any Project Name" [--api http://localhost:8000] [--model-server http://localhost:5002]
"""

import argparse
import hashlib
import json
import sys
import time
from pathlib import Path
from urllib import error, request

BASE = Path(__file__).resolve().parents[1]
KINDS = {  # upload kind -> (file, content type)
    "source_artifact": ("artifacts/model.joblib", "application/octet-stream"),
    "calibration": ("artifacts/calibration.json", "application/json"),
    "label_mapping": ("artifacts/label_mapping.json", "application/json"),
    "input_schema": ("artifacts/input_schema.json", "application/json"),
    "metrics": ("artifacts/metrics.json", "application/json"),
    "params": ("artifacts/params.json", "application/json"),
    "model_insights": ("artifacts/model_insights.json", "application/json"),
}


def call(method, url, token=None, body=None, raw=None, content_type="application/json", expect=(200, 201, 202), extra=None):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    headers = {"Content-Type": content_type} if data is not None else {}
    headers.update(extra or {})
    if token:
        headers["Authorization"] = f"Bearer {token}"
    try:
        with request.urlopen(request.Request(url, data=data, headers=headers, method=method), timeout=120) as response:
            status, payload = response.status, response.read()
    except error.HTTPError as exc:
        status, payload = exc.code, exc.read()
    text = payload.decode("utf-8", "replace")
    parsed = json.loads(text) if text[:1] in ("{", "[") else text
    if status not in expect:
        raise SystemExit(f"{method} {url} -> {status}: {text[:600]}")
    return status, parsed


def wait(label, fetch, done, failed, timeout):
    deadline = time.time() + timeout
    while time.time() < deadline:
        item = fetch()
        if item["status"] in done:
            return item
        if item["status"] in failed:
            raise SystemExit(f"{label} {item['status']}: {item.get('error_message')}")
        time.sleep(4)
    raise SystemExit(f"{label} timed out")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--api", default="http://localhost:8000")
    parser.add_argument("--model-server", default="http://localhost:5002")
    parser.add_argument("--origin", default="http://localhost:5173", help="An origin in CORS_ALLOWED_ORIGINS.")
    parser.add_argument("--email", required=True)
    parser.add_argument("--password-file", type=Path, required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--project-id", help="Reuse an existing Project (skips create).")
    arguments = parser.parse_args()
    api, server = arguments.api.rstrip("/"), arguments.model_server.rstrip("/")
    expected = json.loads((BASE / "fixtures" / "expected_scores.json").read_text())

    password = arguments.password_file.read_text().strip()
    browser = {"X-Requested-With": "XMLHttpRequest", "Origin": arguments.origin}  # the login CSRF guard
    _, tokens = call("POST", f"{api}/api/auth/token/", body={"email": arguments.email, "password": password}, extra=browser)
    token = tokens["access"]

    if arguments.project_id:
        project_id = arguments.project_id
    else:
        files = [
            {"kind": kind, "filename": Path(name).name, "size_bytes": (BASE / name).stat().st_size, "content_type": ctype}
            for kind, (name, ctype) in KINDS.items()
        ]
        _, upload = call(
            "POST", f"{api}/api/projects/preview/upload-urls/", token,
            {"name": arguments.name, "flavor": "sklearn", "artifact_format": "raw", "files": files},
        )
        project_id, assets = upload["project_id"], []
        for item in upload["files"]:
            path = BASE / KINDS[item["kind"]][0]
            call("PUT", item["upload_url"], raw=path.read_bytes(), content_type=item["content_type"], expect=(200,))
            assets.append({"kind": item["kind"], "name": item["filename"], "s3_uri": item["s3_uri"],
                           "checksum": hashlib.sha256(path.read_bytes()).hexdigest()})
        _, project = call(
            "POST", f"{api}/api/projects/", token,
            {"project_id": project_id, "name": arguments.name, "description": "Bank Marketing HGB end to end",
             "access_mode": "private", "flavor": "sklearn", "artifact_format": "raw", "assets": assets},
        )
    _, preview = call("GET", f"{api}/api/projects/{project_id}/preview/", token)
    print("project", project_id, "preview revision", preview["revision"], [a["kind"] for a in preview["assets"]])

    _, build = call("POST", f"{api}/api/projects/{project_id}/builds/", token, {"revision": preview["revision"]})
    build = wait("build", lambda: call("GET", f"{api}/api/builds/{build['id']}/", token)[1], {"ready"}, {"failed", "cancelled"}, 900)
    print("build", build["id"], build["status"], "version", build["version_number"], build["version_id"])

    call("POST", f"{api}/api/builds/{build['id']}/register/", token)
    wait(
        "registration",
        lambda: (lambda b: {"status": b["registration_status"], "error_message": b["registration_error"]})(
            call("GET", f"{api}/api/builds/{build['id']}/", token)[1]
        ),
        {"registered"}, {"failed"}, 300,
    )
    _, build = call("GET", f"{api}/api/builds/{build['id']}/", token)
    print("registered version", build["version_number"], build["version_id"])

    _, deployment = call("POST", f"{api}/api/deployments/", token, {"build": build["id"]})
    deployment = wait(
        "deployment", lambda: call("GET", f"{api}/api/deployments/{deployment['id']}/", token)[1],
        {"succeeded"}, {"failed", "stopped"}, 600,
    )
    print("deployment", deployment["id"], deployment["status"])

    routes = {
        "version": f"{server}/model-versions/{build['version_id']}/predict",
        "champion": f"{server}/projects/{project_id}/champion/predict",
    }
    problems = []
    for name, url in routes.items():
        for row in expected["rows"]:
            _, answer = call("POST", url, token, {"features": row["features"]})
            probability = answer["positive_class_probability"]
            print(f"{name:9} row {str(row['row_id']):>6} p={probability:.6f} expected={row['positive_class_probability']:.6f} {answer['prediction']}")
            if (
                abs(probability - row["positive_class_probability"]) > 1e-9
                or answer["prediction"] != row["label"]
                or answer["class_mapping"] != expected["class_mapping"]
                or answer["calibration_version"] != expected["calibration_version"]
                or answer["decision_threshold"] != expected["decision_threshold"]
            ):
                problems.append((name, row["row_id"]))
    print(json.dumps({"project_id": project_id, "version_id": build["version_id"], "build_id": build["id"], "mismatches": problems}))
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())

"""Probe the Production Diabetes Champion until interrupted or access expires."""

import argparse
import csv
import json
import re
import time
from datetime import UTC, datetime
from getpass import getpass
from pathlib import Path
from uuid import UUID

import requests

PROJECT = "d2438433-a368-49cc-bcde-a1672378eb33"
URL = f"https://mlops-nids-nt114.id.vn/projects/{PROJECT}/champion/predict"


def run(champion, output, token):
    if not re.fullmatch(r"[A-Za-z0-9_.-]+", token):
        raise ValueError("Invalid access token.")
    schema = json.loads((champion / "recipe/feature_schema.json").read_bytes())
    with (champion / "smoke.csv").open(encoding="utf-8", newline="") as stream:
        sample = next(csv.DictReader(stream))
    features = {key: sample[key] for key in schema["feature_order"]}
    for key in schema["numeric_features"]:
        features[key] = float(features[key])
    output.mkdir(parents=True, exist_ok=True)
    with requests.Session() as client, (output / "probe.jsonl").open("a", encoding="utf-8", buffering=1) as log:
        client.headers["Authorization"] = f"Bearer {token}"
        while True:
            row = {"utc": datetime.now(UTC).isoformat(), "status": None, "version_id": None}
            start = time.monotonic()
            try:
                response = client.post(URL, json={"features": features}, timeout=3, allow_redirects=False)
                row["status"] = response.status_code
                if response.status_code == 200:
                    row["version_id"] = str(UUID(str(response.json()["model_version_id"])))
            except (ValueError, KeyError, TypeError):
                row["error"] = "invalid_response"
            except requests.RequestException as exc:
                row["error"] = type(exc).__name__
            row["latency_ms"] = round((time.monotonic() - start) * 1000, 3)
            print(json.dumps(row), file=log)
            if row["status"] in (401, 403):
                return
            time.sleep(max(0, 1 - (time.monotonic() - start)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("champion", type=Path, help="Phase 1 diabetes-logreg directory")
    parser.add_argument("output", type=Path, help="data/rq1-demo/phase3-<UTC>")
    args = parser.parse_args()
    try:
        run(args.champion, args.output, getpass("Demo access JWT: ").strip())
    except KeyboardInterrupt:
        pass
    else:
        raise SystemExit("Access denied. Check the account and resume with a fresh JWT in the same directory.")

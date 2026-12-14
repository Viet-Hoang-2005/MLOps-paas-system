"""Private Docker demo adapter. Only CT owns reservations, accounting and idempotency."""

import argparse
import hmac
import json
import os
import time
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from uuid import UUID

import requests

from replay.rq1.contracts import assert_separate, quota_for
from replay.rq1.evaluator import Evaluator


class Delivery:
    def __init__(self, public, restricted):
        assert_separate(public, restricted)
        for folder, files in ((public, ("samples.csv", "reference.csv")), (restricted, ("labels.csv",))):
            for name in ("manifest.json", *files):
                path = folder / name
                limit = 1 if name == "manifest.json" else 128
                if path.is_symlink() or not path.is_file() or path.stat().st_size > limit * 1024**2:
                    raise ValueError("Invalid sealed input.")
        self.source = Evaluator(public, restricted, "B4", None)
        self.quotas = quota_for(self.source.membership, self.source.manifest, None)
        self.tokens = {}
        self.client = requests.Session()
        self.client.trust_env = False

    def deliver(self, payload, authorization):
        source = self.source
        m = source.manifest
        request_id = str(UUID(payload["request"]))
        pool, items = payload["pool"], payload["items"]
        window = m["windows"][payload["ordinal"] - 1]
        if (
            payload["checksum"] != m["sha256"] or window["ordinal"] != payload["ordinal"]
            or not 0 < len(items) <= self.quotas[pool] or len(set(items.values())) != len(items)
            or any(
                not window["start"] <= source.positions[key] < window["end"]
                or source.membership[key][0] != pool for key in items.values()
            )
        ):
            return 400
        now = datetime.now(UTC)
        deadline = datetime.fromisoformat(payload["deadline"])
        self.tokens = {key: value for key, value in self.tokens.items() if value[0] > now}
        if deadline <= now or m["variant"] == "no-feedback":
            return 204
        elapsed = (now - datetime.fromisoformat(payload["sealed_at"])).total_seconds()
        tick = min(len(source.frame), window["end"] + int(elapsed * m["policy"]["window_size"] / payload["window_seconds"]))
        due = [(str(UUID(item)), key) for item, key in items.items() if 0 <= source.labels.at[key, "available_at"] <= tick]
        if not due:
            return 204
        if authorization.startswith("Bearer "):
            self.tokens[request_id] = (deadline, authorization)
        if request_id not in self.tokens:
            return 428
        stop = time.monotonic() + 8
        for item, key in due:
            if datetime.now(UTC) >= deadline or time.monotonic() >= stop:
                break
            with self.client.post(
                f"http://control-plane:8000/internal/ct/label-requests/{request_id}/feedback/",
                headers={"Authorization": self.tokens[request_id][1], "Idempotency-Key": f"replay:{item}"},
                json={"item_id": item, "label": str(source.labels.at[key, "label"])},
                allow_redirects=False, timeout=(1, 3),
            ) as response:
                if response.status_code == 403:
                    self.tokens.pop(request_id, None)
                    return 428
                if response.status_code == 409:
                    break  # Cancellation, expiry or a concurrent delivery. CT will reconcile.
                if response.status_code != 201:
                    return 503
        return 204


class Handler(BaseHTTPRequestHandler):
    timeout = 5

    def log_message(self, *args):
        pass  # Never log a request, even on malformed input.

    def do_POST(self):
        try:
            size = int(self.headers["Content-Length"])
            if self.path != "/deliver" or not 0 < size <= 2**20:
                raise ValueError
            data = self.rfile.read(size)
            signature = hmac.digest(self.server.key, data, "sha256").hex()
            if not hmac.compare_digest(signature, self.headers.get("X-Replay-Signature", "")):
                status = 403
            else:
                payload = json.loads(data)
                delivery = self.server.bundles[payload["checksum"]]
                status = delivery.deliver(payload, self.headers.get("Authorization", ""))
        except (ValueError, TypeError, KeyError, IndexError, AttributeError, ArithmeticError, RecursionError):
            status = 400
        except OSError:
            status = 503
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()


class Server(HTTPServer):
    def handle_error(self, request, client_address):
        pass  # Avoid printing transport exceptions or payloads.


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", nargs=2, action="append", required=True, type=Path)
    args = parser.parse_args()
    try:
        bundles = [Delivery(*pair) for pair in args.bundle]
        key = os.environ["RQ1_REPLAY_EVALUATOR_KEY"].encode()
        if not key:
            raise ValueError
    except (OSError, KeyError, TypeError, ValueError, AttributeError, IndexError, ArithmeticError, RecursionError):
        raise SystemExit("Invalid Evaluator configuration or sealed inputs.") from None
    with Server(("0.0.0.0", 8090), Handler) as server:
        server.key = key
        server.bundles = {bundle.source.manifest["sha256"]: bundle for bundle in bundles}
        server.serve_forever()


if __name__ == "__main__":
    main()

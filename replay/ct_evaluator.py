"""Private Replay feedback adapter. CT owns reservations and accounting."""

import argparse
import csv
import hmac
import json
import os
import time
from datetime import UTC, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import BoundedSemaphore, Lock
from urllib.parse import urlsplit
from uuid import UUID

import requests

from replay.rq1.contracts import assert_separate, quota_for
from replay.rq1.evaluator import Evaluator
from replay.session_labels import grant_items, read_labels, timestamp


class FeedbackDelivery:
    def __init__(self, control_plane_url):
        self.tokens = {}
        self.control_plane_url = control_plane_url.rstrip("/")
        self.token_lock = Lock()
        self.request_locks = tuple(Lock() for _ in range(64))

    def _authorization(self, scope, deadline, authorization, now):
        with self.token_lock:
            self.tokens = {key: value for key, value in self.tokens.items() if value[0] > now}
            if authorization.startswith("Bearer "):
                self.tokens[scope] = (deadline, authorization)
            return self.tokens.get(scope)

    def _feedback(self, client, scope, request_id, labels, deadline, authorization):
        stop = time.monotonic() + 8
        for item, label in labels.items():
            if datetime.now(UTC) >= deadline or time.monotonic() >= stop:
                break
            with client.post(
                f"{self.control_plane_url}/internal/ct/label-requests/{request_id}/feedback/",
                headers={"Authorization": authorization, "Idempotency-Key": f"replay:{item}"},
                json={"item_id": item, "label": label},
                allow_redirects=False, timeout=(1, 3),
            ) as response:
                if response.status_code == 403:
                    with self.token_lock:
                        self.tokens.pop(scope, None)
                    return 428
                if response.status_code == 409:
                    break  # Cancellation, expiry or a concurrent delivery. CT will reconcile.
                if response.status_code != 201:
                    return 503
        return 204


class Delivery(FeedbackDelivery):
    def __init__(self, public, restricted, *, control_plane_url="http://control-plane:8000"):
        super().__init__(control_plane_url)
        assert_separate(public, restricted)
        for folder, files in ((public, ("samples.csv", "reference.csv")), (restricted, ("labels.csv",))):
            for name in ("manifest.json", *files):
                path = folder / name
                limit = 1 if name == "manifest.json" else 128
                if path.is_symlink() or not path.is_file() or path.stat().st_size > limit * 1024**2:
                    raise ValueError("Invalid sealed input.")
        self.source = Evaluator(public, restricted, "B4", None)
        self.quotas = quota_for(self.source.membership, self.source.manifest, None)

    def deliver(self, payload, authorization):
        request_id = UUID(payload["request"])
        with self.request_locks[request_id.int % len(self.request_locks)]:
            return self._deliver(payload, str(request_id), authorization)

    def _deliver(self, payload, request_id, authorization):
        source = self.source
        m = source.manifest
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
        if deadline <= now or m["variant"] == "no-feedback":
            return 204
        elapsed = (now - datetime.fromisoformat(payload["sealed_at"])).total_seconds()
        tick = min(len(source.frame), window["end"] + int(elapsed * m["policy"]["window_size"] / payload["window_seconds"]))
        due = [(str(UUID(item)), key) for item, key in items.items() if 0 <= source.labels.at[key, "available_at"] <= tick]
        if not due:
            return 204
        token = self._authorization(request_id, deadline, authorization, now)
        if token is None:
            return 428
        labels = {item: str(source.labels.at[key, "label"]) for item, key in due}
        with requests.Session() as client:
            client.trust_env = False
            return self._feedback(client, request_id, request_id, labels, deadline, token[1])


class SessionDelivery(FeedbackDelivery):
    def deliver(self, payload, authorization):
        request = UUID(payload["request"])
        session = UUID(payload["session_id"])
        deadline = timestamp(payload["deadline"])
        grant_expires = timestamp(payload["grant_expires_at"])
        scope = (UUID(payload["project_id"]), session, UUID(payload["revision_id"]),
                 UUID(payload["snapshot_id"]), payload["labels_sha256"], request, deadline)
        items = grant_items(payload, session)
        with self.request_locks[request.int % len(self.request_locks)]:
            now = datetime.now(UTC)
            if deadline <= now:
                return 204
            if grant_expires <= now:
                return 403
            token = self._authorization(scope, deadline, authorization, now)
            if token is None:
                return 428
            with requests.Session() as client:
                client.trust_env = False
                labels = read_labels(client, payload, items)
                return self._feedback(client, scope, str(request), labels, min(deadline, grant_expires), token[1])


class Handler(BaseHTTPRequestHandler):
    timeout = 5

    def log_message(self, *args):
        pass  # Never log a request, even on malformed input.

    def do_GET(self):
        if self.path == "/healthz":
            status = 200
        elif self.path == "/readyz":
            status = 200 if getattr(self.server, "bundles", None) or self.server.session_delivery else 503
        else:
            status = 404
        self.send_response(status)
        self.end_headers()

    def do_POST(self):
        try:
            size = int(self.headers["Content-Length"])
            # A 20,000-row session request can exceed the 1 MiB RQ1 limit.
            limit = 20 * 2**20 if self.server.session_delivery else 2**20
            if self.path != "/deliver" or not 0 < size <= limit:
                raise ValueError
            status = 503
            if self.server.delivery_slots.acquire(blocking=False):
                try:
                    status = self._deliver(size)
                finally:
                    self.server.delivery_slots.release()
        except (ValueError, TypeError, KeyError, IndexError, AttributeError, ArithmeticError, RecursionError, csv.Error):
            status = 400
        except OSError:
            status = 503
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def _deliver(self, size):
        data = self.rfile.read(size)
        signature = hmac.digest(self.server.key, data, "sha256").hex()
        if not hmac.compare_digest(signature, self.headers.get("X-Replay-Signature", "")):
            return 403
        payload = json.loads(data)
        if payload.get("mode") == "session-v1":
            delivery = self.server.session_delivery
            if delivery is None:
                return 400
        else:
            if size > 2**20:
                return 400
            delivery = self.server.bundles[payload["checksum"]]
        return delivery.deliver(payload, self.headers.get("Authorization", ""))


class Server(ThreadingHTTPServer):
    delivery_slots = BoundedSemaphore(4)
    session_delivery = None

    def handle_error(self, request, client_address):
        pass  # Avoid printing transport exceptions or payloads.


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", nargs=2, action="append", default=[], type=Path)
    parser.add_argument("--self-service", action="store_true")
    args = parser.parse_args()
    if not args.bundle and not args.self_service:
        parser.error("Specify --bundle or --self-service.")
    try:
        url = os.getenv("CONTROL_PLANE_INTERNAL_URL", "http://control-plane:8000")
        parsed = urlsplit(url)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username or parsed.password \
                or parsed.query or parsed.fragment or parsed.path.rstrip("/"):
            raise ValueError
        bundles = [Delivery(*pair, control_plane_url=url) for pair in args.bundle]
        by_checksum = {bundle.source.manifest["sha256"]: bundle for bundle in bundles}
        key = (os.environ.get("REPLAY_EVALUATOR_KEY") or os.environ["RQ1_REPLAY_EVALUATOR_KEY"]).encode()
        if not key or len(by_checksum) != len(bundles):
            raise ValueError
    except (OSError, KeyError, TypeError, ValueError, AttributeError, IndexError, ArithmeticError, RecursionError):
        raise SystemExit("Invalid Evaluator configuration or sealed inputs.") from None
    with Server(("0.0.0.0", 8090), Handler) as server:
        server.key = key
        server.bundles = by_checksum
        if args.self_service:
            server.session_delivery = SessionDelivery(url)
        server.serve_forever()


if __name__ == "__main__":
    main()

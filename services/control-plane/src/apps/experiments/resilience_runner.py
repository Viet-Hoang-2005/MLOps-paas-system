"""Runner core: one fault case at a time, undo always, evidence sealed in the importer's format."""

import contextlib
import hashlib
import json
import signal
import threading
import time
import zlib
from datetime import UTC, datetime
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

from django.db import connection, connections

from apps.experiments.rq2 import GROUPS, PROTOCOL, REQUIRED


class Interrupted(BaseException):
    """SIGINT/SIGTERM. BaseException so scenario code cannot swallow it before cleanup."""


class CaseTimeout(Exception):
    pass


class TargetBusy(Exception):
    pass


class HarnessError(Exception):
    """The Runner or the lab setup broke. This is not an observed outcome of the system under test."""


def now():
    return datetime.now(UTC)


class Attempt:
    def __init__(self, *, project, owner, variant, seed, revision, attempt=1, warmup=False, probe=None,
                 timeout=None, tick=None, baseline=None, followup=None):
        group = GROUPS[variant]
        self.project, self.owner, self.variant, self.seed = project, owner, variant, seed
        self.group, self.revision, self.attempt, self.warmup = group, revision, attempt, warmup
        self.measured = variant in group["mttr"]
        self.timeout = timeout or group["total_seconds"]
        self.observe = group["observe_seconds"]
        self.tick = tick or PROTOCOL["probe_seconds"]
        self.baseline = PROTOCOL["baseline_seconds"] if baseline is None else baseline
        self.followup = PROTOCOL["followup_seconds"] if followup is None else followup
        self.probe = probe
        self.id = uuid5(NAMESPACE_URL, f"rq2/{revision}/{variant}/{seed}/{attempt}/{int(warmup)}")
        self.steps, self.probes, self.invariants, self.reasons = [], [], {}, {}
        self.business_ids, self.log_refs, self.logical_jobs = {}, [], 0
        self.outcome, self.reason = "passed", "observed"
        self.harness_error = None
        self._undo, self._stop, self._started = [], threading.Event(), time.monotonic()

    def mark(self, step):
        if step not in {s["step"] for s in self.steps}:
            self.steps.append({"step": step, "at": now().isoformat()})

    def check(self, name, ok, reason=""):
        self.invariants[name] = bool(ok)
        if not ok:
            self.reasons[name] = (reason or name)[:256]

    def undo(self, action):
        """Register the inverse of a fault before applying it."""
        self._undo.append(action)

    def wait_until(self, condition, timeout, poll=None):
        """Poll until true. Raise CaseTimeout at the per-step or whole-case deadline."""
        end = time.monotonic() + timeout
        while not condition():
            if time.monotonic() >= end or time.monotonic() - self._started > self.timeout:
                raise CaseTimeout("Condition not reached before the deadline.")
            time.sleep(poll or self.tick)

    def _probing(self):
        try:
            self._probe_loop()
        finally:
            connections.close_all()

    def _probe_loop(self):
        while not self._stop.is_set():
            begin = time.monotonic()
            at, version, ok = now().isoformat(), None, True
            try:
                version = self.probe()
            except Exception:
                ok = False
            self.probes.append({"at": at, "ok": ok, "version": version if ok else None,
                                "latency_ms": round((time.monotonic() - begin) * 1000, 3)})
            self._stop.wait(max(0, self.tick - (time.monotonic() - begin)))

    def run(self, scenario, setup=None):
        thread = threading.Thread(target=self._probing, daemon=True)
        self.mark("started")
        try:
            if setup:
                try:
                    setup(self)
                except Exception as exc:
                    self.harness_error = f"lab setup: {type(exc).__name__}: {exc}"[:256]
                    raise
            if self.probe:
                thread.start()
                time.sleep(self.baseline + self.tick)
            scenario(self)
            time.sleep(self.followup + 2 * self.tick if self.probe else 0)
        except CaseTimeout as exc:
            self.outcome, self.reason = "timeout", str(exc)
        except Interrupted:
            self.outcome, self.reason = "failed", "interrupted"
            self.harness_error = "interrupted"
        except Exception as exc:
            self.outcome, self.reason = "failed", f"{type(exc).__name__}: {exc}"[:256]
            self.harness_error = self.harness_error or self.reason
        finally:
            self._stop.set()
            if thread.is_alive():
                thread.join(self.tick + PROTOCOL["probe_timeout_seconds"])
            self._cleanup()
        return self._finish()

    def _cleanup(self):
        failures = []
        while self._undo:
            action = self._undo.pop()
            try:
                action()
            except BaseException as exc:  # keep undoing even if one action fails
                failures.append(f"{type(exc).__name__}: {exc}"[:80])
        self.check("cleanup", not failures, "undo failed: " + "; ".join(failures))

    def stop_reason(self):
        """Why the batch must stop, or None. A failure or timeout the system caused is a sample, not a stop."""
        if self.harness_error:
            return f"harness error: {self.harness_error}"
        broken = sorted(name for name in REQUIRED if self.invariants.get(name) is False)
        if broken:
            return f"invariant violated: {','.join(broken)}"

    def _finish(self):
        if self.outcome == "passed":
            failed = [k for k, ok in self.invariants.items() if not ok]
            if failed or not REQUIRED.issubset(self.invariants):
                self.outcome, self.reason = "failed", f"invariants: {','.join(failed) or 'missing'}"
                if not failed:
                    self.harness_error = "the case ended without checking every invariant"
        return {
            "schema_version": 1, "id": str(self.id), "project_id": str(self.project.public_id),
            "owner_id": str(self.owner.public_id), "scenario": self.group["group"], "variant": self.variant,
            "revision": self.revision, "seed": self.seed, "warmup": self.warmup, "attempt": self.attempt,
            "logical_jobs": self.logical_jobs, "outcome": self.outcome, "reason": self.reason,
            "invariants": self.invariants, "invariant_reasons": self.reasons,
            "business_ids": {k: str(v) for k, v in self.business_ids.items()},
            "timeline": self.steps, "probes": self.probes, "log_refs": self.log_refs,
        }


@contextlib.contextmanager
def target_lock(name):
    """One case per target. A Postgres advisory lock dies with its connection, so a crash frees it."""
    if connection.vendor != "postgresql":
        yield
        return
    key = zlib.crc32(name.encode())
    conn = connections.create_connection("default")
    try:
        with conn.cursor() as cursor:
            cursor.execute("SELECT pg_try_advisory_lock(%s)", [key])
            if not cursor.fetchone()[0]:
                raise TargetBusy(name)
        yield
    finally:
        conn.close()


@contextlib.contextmanager
def interruptible():
    def stop(signum, frame):
        raise Interrupted(signum)

    old = {s: signal.signal(s, stop) for s in (signal.SIGINT, signal.SIGTERM)} \
        if threading.current_thread() is threading.main_thread() else {}
    try:
        yield
    finally:
        for sig, handler in old.items():
            signal.signal(sig, handler)


def seal(document, directory):
    """Write the evidence file and return (path, sha256) for import_resilience."""
    raw = json.dumps(document, sort_keys=True).encode()
    path = Path(directory) / f"{document['variant']}-{document['id']}.json"
    path.write_bytes(raw)
    return path, hashlib.sha256(raw).hexdigest()

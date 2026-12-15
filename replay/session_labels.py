"""Read only requested labels from a sealed self-service snapshot."""

import csv
import hashlib
import re
import time
from datetime import datetime
from io import TextIOWrapper
from tempfile import SpooledTemporaryFile
from urllib.parse import urlsplit
from uuid import UUID, uuid5


def timestamp(value):
    instant = datetime.fromisoformat(value)
    if instant.tzinfo is None:
        raise ValueError("Label times require a timezone.")
    return instant


def grant_items(payload, session):
    items = payload["items"]
    if not isinstance(items, list) or not 0 < len(items) <= 20_000:
        raise ValueError("Invalid label grant items.")
    by_source = {}
    callbacks = set()
    for item in items:
        source = item["source_sample_id"]
        callback = str(UUID(item["item_id"]))
        if (
            not isinstance(source, str) or not 0 < len(source) <= 128
            or uuid5(session, source) != UUID(item["session_sample_id"])
            or source in by_source or callback in callbacks
        ):
            raise ValueError("Invalid session sample identity.")
        by_source[source] = callback
        callbacks.add(callback)
    return by_source


def _due(arrival, cutoff):
    if cutoff is None:
        return True
    if not arrival:
        return False
    return (int(arrival) <= cutoff) if type(cutoff) is int else timestamp(arrival) <= cutoff


def read_labels(client, payload, items):
    url = payload["labels_url"]
    parsed = urlsplit(url)
    checksum = payload["labels_sha256"]
    cutoff = payload["label_cutoff"]
    if cutoff is not None and type(cutoff) is not int:
        cutoff = timestamp(cutoff)
    if (
        parsed.scheme not in {"http", "https"} or not parsed.hostname
        or parsed.username or parsed.password or parsed.fragment or not re.fullmatch(r"[0-9a-f]{64}", checksum)
    ):
        raise ValueError("Invalid sealed label reference.")
    digest = hashlib.sha256()
    size = 0
    stop = time.monotonic() + 8
    with SpooledTemporaryFile(max_size=2**20) as spool:
        with client.get(url, stream=True, timeout=(2, 4), allow_redirects=False) as response:
            if response.status_code != 200:
                raise OSError("Label object unavailable.")
            for chunk in response.iter_content(chunk_size=2**16):
                size += len(chunk)
                if size > 512 * 2**20:
                    raise ValueError("Label object is oversized.")
                if time.monotonic() >= stop:
                    raise OSError("Label object did not arrive in time.")
                digest.update(chunk)
                spool.write(chunk)
        if digest.hexdigest() != checksum:
            raise ValueError("Label object digest mismatch.")
        spool.seek(0)
        labels = {}
        seen = set()
        with TextIOWrapper(spool, encoding="utf-8", newline="") as stream:
            rows = csv.reader(stream, strict=True)
            if next(rows, None) != ["sample_id", "label", "label_time"]:
                raise ValueError("Invalid label object header.")
            for source, label, arrival in rows:
                if source in items:
                    if source in seen or label not in {"0", "1"}:
                        raise ValueError("Invalid label object entry.")
                    seen.add(source)
                    if _due(arrival, cutoff):
                        labels[items[source]] = label
        if seen != items.keys():
            raise ValueError("Requested sample missing from sealed labels.")
    return labels

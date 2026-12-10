"""Read checksum-pinned inputs for CT without consulting live telemetry."""

import hashlib
import json
from contextlib import contextmanager
from tempfile import TemporaryFile

import pandas as pd
import requests


@contextmanager
def verified_input(url, expected, max_bytes):
    digest = hashlib.sha256()
    size = 0
    with TemporaryFile() as stream, requests.get(url, stream=True, timeout=(5, 20)) as response:
        response.raise_for_status()
        for part in response.iter_content(chunk_size=1024**2):
            size += len(part)
            if size > max_bytes:
                raise ValueError("CT input exceeds the configured size limit.")
            digest.update(part)
            stream.write(part)
        if not expected or digest.hexdigest() != expected:
            raise ValueError("CT input checksum mismatch.")
        stream.seek(0)
        yield stream


def load_current(url, checksum):
    with verified_input(url, checksum, 128 * 1024**2) as stream:
        records = (json.loads(line) for line in stream)
        return pd.DataFrame.from_records(
            {**row["features"], "prediction": row["prediction"]} for row in records if row["quality"] == "accepted"
        )


def load_reference(url, checksum):
    with verified_input(url, checksum, 500 * 1024**2) as stream:
        return pd.read_csv(stream)

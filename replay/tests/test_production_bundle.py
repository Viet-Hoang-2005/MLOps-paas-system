import hashlib
import io
import tarfile
from contextlib import closing
from types import SimpleNamespace

import pytest

from replay.production_bundle import PUBLIC, fetch


def transfer(monkeypatch, members):
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode="w:gz") as archive:
        for name in members:
            metadata = tarfile.TarInfo(name)
            metadata.size = 2
            archive.addfile(metadata, io.BytesIO(b"{}"))
    payload = data.getvalue()
    checksum = hashlib.sha256(payload).hexdigest()
    monkeypatch.setenv("RQ1_BUCKET", "test-rq1")
    monkeypatch.setenv("RQ1_PUBLIC_SHA256", checksum)
    stream = SimpleNamespace(
        iter_chunks=lambda _: iter((payload,)), close=lambda: None,
    )
    # boto3 StreamingBody exposes a context manager.
    body = closing(stream)
    body.iter_chunks = stream.iter_chunks

    def get_object(*, Bucket, Key):
        assert Bucket == "test-rq1"
        assert Key == f"research/rq1/phase2/public/{checksum}.tar.gz"
        return {"Body": body}

    monkeypatch.setattr("boto3.client", lambda *args, **kwargs: SimpleNamespace(get_object=get_object))


def test_fetch_only_expected_members(monkeypatch, tmp_path):
    transfer(monkeypatch, (*PUBLIC, "catalog.json"))
    fetch("public", tmp_path)
    assert {p.relative_to(tmp_path).as_posix() for p in tmp_path.rglob("*") if p.is_file()} == {
        *PUBLIC, "catalog.json",
    }


@pytest.mark.parametrize("extra", ["../labels.csv", "catalog.json", "labels.csv"])
def test_fetch_rejects_extra_or_duplicate_members(monkeypatch, tmp_path, extra):
    transfer(monkeypatch, (*PUBLIC, "catalog.json", extra))
    with pytest.raises(ValueError, match="Invalid Replay archive member"):
        fetch("public", tmp_path)


def test_fetch_rejects_digest_mismatch_before_extraction(monkeypatch, tmp_path):
    transfer(monkeypatch, (*PUBLIC, "catalog.json"))
    monkeypatch.setenv("RQ1_PUBLIC_SHA256", "0" * 64)
    body = SimpleNamespace()
    payload = b"invalid"
    body.iter_chunks = lambda _: iter((payload,))
    body.close = lambda: None
    response = SimpleNamespace(get_object=lambda **kwargs: {"Body": closing(body)})
    monkeypatch.setattr("boto3.client", lambda *args, **kwargs: response)
    with pytest.raises(ValueError, match="checksum mismatch"):
        fetch("public", tmp_path)
    assert not list(tmp_path.iterdir())

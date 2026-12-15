import importlib.util
import io
import zipfile
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "fetch_bank_marketing.py"
spec = importlib.util.spec_from_file_location("fetch_bank_marketing", SCRIPT)
fetch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fetch)

CSV = b'"age";"y"\r\n56;"no"\r\n57;"yes"\r\n'
MEMBER = "bank-additional/bank-additional-full.csv"


def archive(files):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as zf:
        for name, data in files.items():
            zf.writestr(name, data)
    return stream.getvalue()


def build(csv=CSV, member=MEMBER):
    inner = archive({member: csv})
    outer = archive({"bank-additional.zip": inner})
    source = {
        **fetch.SOURCE, "zip_sha256": fetch.sha256(outer), "inner_zip_sha256": fetch.sha256(inner),
        "sha256": fetch.sha256(CSV), "bytes": len(CSV),
    }
    return outer, source


def test_fetch_writes_the_verified_csv(tmp_path):
    outer, source = build()
    (tmp_path / "bank.zip").write_bytes(outer)
    target = fetch.fetch(tmp_path / "out", zip_path=tmp_path / "bank.zip", source=source)
    assert target.read_bytes() == CSV
    assert fetch.fetch(tmp_path / "out", zip_path=tmp_path / "bank.zip", source=source) == target


def test_fetch_rejects_a_changed_archive():
    outer, source = build()
    with pytest.raises(SystemExit, match="archive SHA-256"):
        fetch.extract(outer + b"x", source)


def test_fetch_rejects_a_changed_csv():
    outer, source = build(csv=CSV + b'58;"no"\r\n')
    with pytest.raises(SystemExit, match="SHA-256"):
        fetch.extract(outer, source)


def test_fetch_reads_only_the_named_member():
    outer, source = build(member="../../etc/evil.csv")
    with pytest.raises(SystemExit, match="has no bank-additional/bank-additional-full.csv"):
        fetch.extract(outer, source)


def test_fetch_refuses_to_overwrite_a_different_file(tmp_path):
    outer, source = build()
    (tmp_path / "out").mkdir()
    (tmp_path / "out" / "bank-additional-full.csv").write_bytes(b"other")
    with pytest.raises(SystemExit, match="different checksum"):
        fetch.fetch(tmp_path / "out", download=lambda s: outer, source=source)


def test_download_url_must_be_the_pinned_https_host():
    with pytest.raises(SystemExit, match="pinned https host"):
        fetch.download({**fetch.SOURCE, "download_url": "http://archive.ics.uci.edu/x.zip"})
    with pytest.raises(SystemExit, match="pinned https host"):
        fetch.download({**fetch.SOURCE, "download_url": "https://example.com/x.zip"})


def test_the_pinned_source_is_complete():
    source = fetch.SOURCE
    assert source["license"] == "CC-BY-4.0" and source["download_host"] == "archive.ics.uci.edu"
    assert all(len(source[key]) == 64 for key in ("zip_sha256", "inner_zip_sha256", "sha256"))

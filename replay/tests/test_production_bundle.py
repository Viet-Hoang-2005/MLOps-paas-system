import hashlib
import io
import json
import tarfile
from types import SimpleNamespace

import pytest
from botocore.response import StreamingBody

from replay.production_bundle import EPISODE, KEYS, PROVISION, PUBLIC, fetch, package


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
    body = StreamingBody(io.BytesIO(payload), len(payload))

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


@pytest.mark.parametrize("baf", [False, True])
def test_package_and_fetch_s3_preserves_s0(monkeypatch, tmp_path, baf):
    s3 = "diabetes-logreg/1701/S3/age"
    baf_s3 = "baf-mlp/1701/S3/age"
    for episode in (EPISODE, s3, baf_s3):
        folder = tmp_path / "pilot-public" / episode
        folder.mkdir(parents=True)
        for name in ("manifest.json", "samples.csv", "reference.csv"):
            (folder / name).write_text("{}")
    for root in ("provision", "baf"):
        for name in PROVISION:
            path = tmp_path / root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(root)

    def delivery(public, restricted):
        episode = public.relative_to(tmp_path / "pilot-public").as_posix()
        assert restricted == tmp_path / "pilot-private" / episode
        return SimpleNamespace(source=SimpleNamespace(manifest={
            "episode": episode, "scope": "pilot", "sha256": hashlib.sha256(episode.encode()).hexdigest(),
        }))

    monkeypatch.setattr("replay.ct_evaluator.Delivery", delivery)
    output = tmp_path / "out"
    options = {"baf_s3": (tmp_path / "baf", "baf-project", "baf-version")} if baf else {"include_s3": True}
    package(output, tmp_path, tmp_path / "provision", "project", "champion", **options)
    entries = json.loads((output / "public-catalog.json").read_bytes())
    catalog = entries["project"]
    assert all(catalog[key]["episode"] == EPISODE for key in KEYS)
    if baf:
        with pytest.raises(ValueError, match="own project"):
            package(tmp_path / "invalid-project", tmp_path, tmp_path / "provision", "project", "champion",
                    baf_s3=(tmp_path / "baf", "project", "baf-version"))
        assert set(catalog) == set(KEYS)
        assert entries["baf-project"]["pilot-baf-s3-1701-age"]["episode"] == baf_s3
        config = json.loads((output / "provision-catalog.json").read_bytes())["baf-project"][0]
        assert config["champion_id"] == "baf-version"
        assert config["automation_recipe"] == "/rq1/provision/baf-mlp/recipe"
        with tarfile.open(output / "provision.tar.gz") as archive:
            assert archive.extractfile("baf-mlp/recipe/train.py").read() == b"baf"
            assert archive.extractfile("recipe/train.py").read() == b"provision"
        with tarfile.open(output / "public.tar.gz") as archive:
            assert archive.extractfile("baf-mlp/feature_schema.json").read() == b"baf"
            assert archive.extractfile("diabetes-logreg/feature_schema.json").read() == b"provision"
        s3 = baf_s3
    else:
        assert catalog["pilot-s3-1701-age"] == {"episode": s3, "checksum": hashlib.sha256(s3.encode()).hexdigest()}
    with tarfile.open(output / "public.tar.gz") as archive:
        members = archive.getnames()
    expected = {
        *PUBLIC, "catalog.json", *(f"{s3}/{n}" for n in ("manifest.json", "samples.csv", "reference.csv")),
    }
    if baf:
        expected.add("baf-mlp/feature_schema.json")
    assert set(members) == expected
    selection = {"baf_s3": True} if baf else {"include_s3": True}
    transfer(monkeypatch, members)
    fetch("public", tmp_path / "public", **selection)
    transfer(monkeypatch, members)
    with pytest.raises(ValueError, match="Invalid Replay archive member"):
        fetch("public", tmp_path / "default")
    transfer(monkeypatch, [*members, f"{s3}/labels.csv"])
    with pytest.raises(ValueError, match="Invalid Replay archive member"):
        fetch("public", tmp_path / "invalid", **selection)
    transfer(monkeypatch, (*PUBLIC, "catalog.json"))
    with pytest.raises(ValueError, match="Incomplete Replay archive"):
        fetch("public", tmp_path / "incomplete", **selection)


@pytest.mark.parametrize("extra", ["../labels.csv", "catalog.json", "labels.csv"])
def test_fetch_rejects_extra_or_duplicate_members(monkeypatch, tmp_path, extra):
    transfer(monkeypatch, (*PUBLIC, "catalog.json", extra))
    with pytest.raises(ValueError, match="Invalid Replay archive member"):
        fetch("public", tmp_path)


def test_fetch_rejects_digest_mismatch_before_extraction(monkeypatch, tmp_path):
    transfer(monkeypatch, (*PUBLIC, "catalog.json"))
    monkeypatch.setenv("RQ1_PUBLIC_SHA256", "0" * 64)
    payload = b"invalid"
    body = StreamingBody(io.BytesIO(payload), len(payload))
    response = SimpleNamespace(get_object=lambda **kwargs: {"Body": body})
    monkeypatch.setattr("boto3.client", lambda *args, **kwargs: response)
    with pytest.raises(ValueError, match="checksum mismatch"):
        fetch("public", tmp_path)
    assert not list(tmp_path.iterdir())

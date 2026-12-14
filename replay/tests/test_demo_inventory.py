import json

import pytest

from replay.demo import inventory as inv
from replay.demo import report
from replay.demo.protocol import load
from replay.pilot_data import json_digest


def test_hash_and_access(tmp_path):
    p = tmp_path / "model.pt"
    rows = {}
    inv.check(rows, "missing", inv.digest, p)
    p.write_bytes(b"0")
    checksum = inv.digest(p)
    p.write_bytes(b"1")
    inv.check(rows, "broken", inv.digest, p, checksum)

    def denied():
        raise PermissionError

    inv.check(rows, "denied", denied)
    assert [row["status"] for row in rows.values()] == ["MISSING", "FAIL", "UNVERIFIED"]


def test_missing_dataset_aggregated(tmp_path):
    rows = inv.inventory(tmp_path, *load())
    assert rows["baf-mlp/champion/preprocessor.skops"]["status"] == "MISSING"
    assert rows["diabetes-logreg/split"]["status"] == "MISSING"
    assert rows["pilot-summary"]["status"] == "MISSING"
    assert "diabetes-logreg/champion/preprocessor.skops" not in rows


def test_patient_overlap(monkeypatch, tmp_path):
    locked = {"snapshot_id": "s", "split": {}, "pilot_manifest_sha256": "a"}
    monkeypatch.setattr(
        inv, "verify_bundle", lambda *a: dict(locked, model="diabetes-logreg")
    )
    monkeypatch.setattr(inv, "digest", lambda *a: "a")
    monkeypatch.setattr(
        inv,
        "align_bundle",
        lambda folder, m, scope: {"sample_id": [scope], "patient_nbr": ["same"]},
    )
    with pytest.raises(ValueError, match="Overlapping"):
        inv.split(tmp_path, "diabetes-logreg", locked)


def test_index(tmp_path):
    p, d, l = load()
    model = "diabetes-logreg"
    name = tmp_path / f"index-{model}-pilot-all-1701.json"
    entries = [
        {"episode": f"{model}/1701/{s}/{v}", "status": "BLOCKED", "reason": "test"}
        for s, v in inv.variants(d, model)
    ]
    entries[0]["status"] = "READY"
    name.write_text(
        json.dumps(
            {
                "version": 1,
                "model": model,
                "scope": "pilot",
                "design_sha256": json_digest(d),
                "episodes": entries,
            }
        )
    )
    rows = {}
    inv.index_checks(rows, tmp_path, tmp_path, model, d, p, l["models"][model])
    assert rows[entries[0]["episode"]]["status"] == "MISSING"
    assert rows[entries[1]["episode"]]["status"] == "BLOCKED"


def test_sealed_reports(tmp_path, monkeypatch):
    monkeypatch.setattr(report, "git", lambda *a: "abc")
    p, _, _ = load()
    digests = []
    for n in range(2):
        root = tmp_path / str(n)
        for name in ("inventory", "infrastructure"):
            report.capture(root, name, p, {"pilot-lock": {"status": "PASS"}})
        m = report.report(root, p)
        digests.append(m["input_sha256"])
        assert not m["readiness"]["paid_execution_allowed"]
        assert report.verify(root / "manifest.json", p) == m
        (root / "inventory.json").write_text('{"sha256":"wrong"}')
        with pytest.raises(ValueError):
            report.verify(root / "manifest.json", p)
    assert digests[0] == digests[1]


def test_distinct_reviews_bound_to_manifest(tmp_path):
    for name in ("alice", "bob"):
        report.seal(
            tmp_path / "reviews" / (json_digest(name) + ".json"),
            {
                "reviewer": name,
                "result": "verified_inputs",
                "manifest_sha256": "approved",
            },
        )
    assert report.review_count(tmp_path, "approved") == 2
    with pytest.raises(ValueError):
        report.review_count(tmp_path, "other")


def test_private_bundle_mismatch(tmp_path, monkeypatch):
    def manifest(folder, private=False):
        return {"public_sha256": "different"} if private else {"sha256": "public"}

    monkeypatch.setattr(inv, "read_manifest", manifest)
    with pytest.raises(ValueError, match="lineage"):
        inv.episode(
            tmp_path,
            tmp_path,
            "diabetes-logreg/1701/S0/base",
            {"manifest_sha256": "public"},
            {},
            {},
        )


def test_missing_run_index(tmp_path):
    with pytest.raises(FileNotFoundError):
        inv.summary(tmp_path, {})

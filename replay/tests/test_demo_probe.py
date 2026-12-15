import json
from datetime import UTC, datetime
from unittest.mock import Mock
from uuid import uuid4

import pytest
import requests

from replay.demo import probe


def test_probe_rejects_invalid_header_before_sending(tmp_path):
    with pytest.raises(ValueError, match="Invalid access token"):
        probe.run(tmp_path, tmp_path, "bad\nheader")


@pytest.mark.parametrize("pinned", [False, True])
def test_probe_records_serving_version_and_failures_without_payloads(tmp_path, monkeypatch, pinned):
    (tmp_path / "recipe").mkdir()
    (tmp_path / "recipe/feature_schema.json").write_text(json.dumps({
        "feature_order": ["age", "count"], "numeric_features": ["count"],
    }))
    (tmp_path / "smoke.csv").write_text("age,count,probability,sample_id\nold,2,0.5,private\n")
    versions = [str(uuid4()), str(uuid4())]
    responses = [Mock(status_code=200, **{"json.return_value": {"model_version_id": v}}) for v in versions]
    post = Mock(side_effect=[
        responses[0], requests.Timeout("private"), Mock(status_code=503),
        Mock(status_code=200, **{"json.return_value": {}}), responses[1], Mock(status_code=401),
    ])
    monkeypatch.setattr(requests.Session, "post", post)
    monkeypatch.setattr(probe.time, "sleep", lambda _: None)
    version = uuid4() if pinned else None
    probe.run(tmp_path, tmp_path, "private", version=version)
    raw = (tmp_path / "probe.jsonl").read_text()
    rows = [json.loads(line) for line in raw.splitlines()]
    assert "private" not in raw
    route = f"/model-versions/{version}/predict" if pinned else f"/projects/{probe.PROJECT}/champion/predict"
    assert post.call_args.args == ("https://mlops-nids-nt114.id.vn" + route,)
    assert all(r["route"] == route for r in rows)
    assert post.call_args.kwargs["json"] == {"features": {"age": "old", "count": 2}}
    assert post.call_args.kwargs["allow_redirects"] is False
    assert [r["status"] for r in rows] == [200, None, 503, 200, 200, 401]
    assert [r["version_id"] for r in rows if r["version_id"]] == versions
    assert rows[1]["error"] == "Timeout" and rows[3]["error"] == "invalid_response"
    assert all(datetime.fromisoformat(r["utc"]).tzinfo == UTC and r["latency_ms"] >= 0 for r in rows)

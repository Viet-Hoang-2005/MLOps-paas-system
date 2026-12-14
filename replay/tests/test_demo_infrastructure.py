import json

import pytest

from replay.demo.__main__ import parser
from replay.demo.infrastructure import assess, collect


@pytest.mark.parametrize("health,status", [("Healthy", "PASS"), ("Degraded", "FAIL")])
def test_cluster(health, status):
    rows = assess(
        {
            "apps": [
                {
                    "metadata": {"name": "mlops-paas-system"},
                    "status": {
                        "health": {"status": health},
                        "sync": {"status": "Synced", "revision": "sha"},
                        "sensitive": "secret-value",
                    },
                }
            ],
            "settings": {
                "TRAINING_EXECUTION_WATCH_ENABLED": False,
                "RQ1_REPLAY_EVALUATOR_KEY": False,
            },
        }
    )
    assert rows["argo/mlops-paas-system"]["status"] == status
    assert rows["settings/TRAINING_EXECUTION_WATCH_ENABLED"]["status"] == "FAIL"
    assert rows["settings/RQ1_REPLAY_EVALUATOR_KEY"]["status"] == "MISSING"
    assert rows["workflow-image/training-runner"]["status"] == "UNVERIFIED"
    assert "secret-value" not in json.dumps(rows)


def test_no_permissions(monkeypatch, tmp_path):
    monkeypatch.setattr("replay.demo.infrastructure.execute", lambda *a: b"")
    args = parser().parse_args(
        ["infrastructure", "--ssh-host", "user@host", "--output", str(tmp_path)]
    )
    data = collect(args)
    assert not data
    assert assess(data)["experiments/migrations"]["status"] == "UNVERIFIED"


def test_one_replica_without_digest():
    name = "mlops-paas-web"
    deploy = {
        "metadata": {"name": name},
        "status": {"readyReplicas": 2, "updatedReplicas": 2},
        "spec": {
            "replicas": 2,
            "template": {"spec": {"containers": [{"name": "web", "image": "web:v1"}]}},
        },
    }
    pods = [
        {
            "metadata": {"name": name + "-abc-" + str(i)},
            "status": {
                "conditions": [{"type": "Ready", "status": "True"}],
                "containerStatuses": [{"name": "web", "imageID": image}],
            },
        }
        for i, image in enumerate(["sha256:" + "a" * 64, ""])
    ]
    rows = assess({"deploy": [deploy], "pods": pods})
    assert rows["image/web/web"]["status"] == "UNVERIFIED"

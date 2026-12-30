import pytest
from rest_framework.test import APIClient

from apps.ct.models import EvaluationGate
from apps.ct.tests import test_automation
from apps.ct.tests.test_automation import make_candidate, setup

case = test_automation.case

pytestmark = pytest.mark.django_db


def test_version_list_and_detail_expose_ct_lineage(case):
    run = make_candidate(case, setup(case))
    run.display_name = "Nightly CT Retrain"
    run.state = "awaiting_update"
    run.save(update_fields=["display_name", "state"])
    EvaluationGate.objects.filter(run=run).update(
        status="pass",
        metric_name="balanced_accuracy",
        candidate_value=0.84,
        champion_value=0.79,
        reason="",
    )

    client = APIClient()
    client.force_authenticate(case.project.owner)

    list_resp = client.get(f"/api/projects/{case.project.public_id}/versions/")
    assert list_resp.status_code == 200
    items = list_resp.data["results"] if isinstance(list_resp.data, dict) else list_resp.data
    by_id = {item["id"]: item for item in items}

    champion_data = by_id[str(case.champion.public_id)]
    candidate_data = by_id[str(run.candidate.public_id)]

    assert champion_data["ct_lineage"] is None
    assert candidate_data["ct_lineage"] == {
        "run_id": str(run.public_id),
        "run_display_name": "Nightly CT Retrain",
        "parent_version_id": str(case.champion.public_id),
        "parent_version": case.champion.version,
        "run_state": "awaiting_update",
        "gate_status": "pass",
        "gate_metric_name": "balanced_accuracy",
        "gate_candidate_value": 0.84,
        "gate_champion_value": 0.79,
        "gate_reason": "",
    }

    detail_resp = client.get(f"/api/model-versions/{run.candidate.public_id}/")
    assert detail_resp.status_code == 200
    assert detail_resp.data["ct_lineage"] == candidate_data["ct_lineage"]

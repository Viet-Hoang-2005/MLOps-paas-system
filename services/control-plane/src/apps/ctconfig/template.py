from copy import deepcopy

from common.contracts.validator import SCHEMA_VERSION, checksum

TEMPLATE_VERSION = "rq1-v1"

B4 = {
    "document": {
        "kind": "ct.policy",
        "schema_version": SCHEMA_VERSION,
        "title": "B4 policy",
        "template": "b4",
        "mode": "replay",
        "seed": 1701,
        "bindings": {"champion_version_id": None, "dataset_id": None, "recipe_id": None},
        "window": {"size_rows": 500, "duration_seconds": 900, "grace_seconds": 0},
        "audit": {"every_n_windows": 3, "first_round_rows": 96, "second_round_rows": 128},
        "thresholds": {"delta_keep": 0.02, "delta_harm": 0.06, "tau_disagree": 0.05, "min_positive_labels": 1},
        "retrain": {"min_rows": 200, "min_positives": 20},
        "gate": {
            "metric": "average_precision", "min_rows": 300, "min_positives": 25,
            "minimum_primary_improvement": 0.01, "historical_max_primary_loss": 0.01,
            "historical_max_recall_loss": 0.03, "historical_max_brier_increase": 0.01,
        },
        "label_budget": {"pool_percent": {"verify": 60, "train": 20, "gate": 20}, "collection_percent": 110,
                         "quota": {"mode": "auto"}},
        "run_limits": {"deadline_at": None, "max_wall_seconds": 86400},
        "compute_budget": {"max_training_jobs": 1, "max_vcpu_seconds": 7200},
        "cutover": {"mode": "stop_at_candidate"},
    },
    "descriptions": {
        "/title": "Name shown in the Project revision history.",
        "/description": "Optional explanation for the policy settings.",
        "/mode": "Use event-time windows in Replay or wall-clock windows in live CT.",
        "/seed": "Keeps sampling and label-pool assignment reproducible.",
        "/bindings/champion_version_id": "Project Version used for scoring.",
        "/bindings/dataset_id": "Ready Project dataset snapshot for baseline and Replay.",
        "/bindings/recipe_id": "Project training recipe for Candidate runs.",
        "/window/size_rows": "Maximum number of predictions per evidence window.",
        "/window/duration_seconds": "Duration of a live evidence window in seconds.",
        "/window/grace_seconds": "Extra time to accept late predictions in live CT.",
        "/audit/every_n_windows": "Schedule a verification audit every N windows.",
        "/audit/first_round_rows": "Maximum labels requested in the first verification round.",
        "/audit/second_round_rows": "Maximum additional labels requested in the second verification round.",
        "/thresholds/delta_keep": "Maximum acceptable excess error when deciding to keep the Champion.",
        "/thresholds/delta_harm": "Excess error above which evidence can support retraining.",
        "/thresholds/tau_disagree": "Maximum disagreement between quality estimates before verification is needed.",
        "/thresholds/min_positive_labels": "Minimum verified positive labels needed to trust the evidence.",
        "/retrain/min_rows": "Minimum labelled training rows needed before creating a Candidate.",
        "/retrain/min_positives": "Minimum positive examples needed for Candidate training.",
        "/gate/metric": "Primary metric used to compare the Candidate and Champion.",
        "/gate/min_rows": "Minimum labelled rows needed for Gate evaluation.",
        "/gate/min_positives": "Minimum positive examples in the Gate set.",
        "/gate/minimum_primary_improvement": "Minimum primary metric gain on current evidence.",
        "/gate/historical_max_primary_loss": "Largest allowed primary metric loss on historical data.",
        "/gate/historical_max_recall_loss": "Largest allowed historical recall loss.",
        "/gate/historical_max_brier_increase": "Largest allowed historical increase in Brier score.",
        "/label_budget/pool_percent/verify": "Share of eligible predictions assigned to Verify.",
        "/label_budget/pool_percent/train": "Share of eligible predictions assigned to Train.",
        "/label_budget/pool_percent/gate": "Share of eligible predictions assigned to Gate.",
        "/label_budget/collection_percent": "Percentage of the training and Gate targets to collect in auto mode.",
        "/label_budget/quota/mode": "Derive quotas from run size or enter them explicitly.",
        "/label_budget/quota/verify": "Maximum labels revealed for verification in manual mode.",
        "/label_budget/quota/train": "Maximum labels revealed for Candidate training in manual mode.",
        "/label_budget/quota/gate": "Maximum labels revealed for Gate evaluation in manual mode.",
        "/run_limits/deadline_at": "Absolute wall-clock deadline, if set.",
        "/run_limits/max_wall_seconds": "Maximum elapsed wall time for a run in seconds.",
        "/compute_budget/max_training_jobs": "Maximum Candidate training jobs for the run.",
        "/compute_budget/max_vcpu_seconds": "Maximum virtual CPU seconds for training.",
        "/cutover/mode": "Controls live traffic changes after the Gate.",
    },
    "provenance": "user_chosen",
}


def _preset(template_id, name, description, **overrides):
    doc = deepcopy(B4["document"])
    doc["title"] = name
    for section, values in overrides.items():
        if isinstance(values, dict) and isinstance(doc.get(section), dict):
            doc[section] = {**doc[section], **values}
        else:
            doc[section] = values
    return {
        "id": template_id,
        "version": TEMPLATE_VERSION,
        "name": name,
        "description": description,
        "checksum": checksum(doc),
        "document": doc,
        "descriptions": B4["descriptions"],
        "provenance": B4["provenance"],
    }


RQ1_TEMPLATES = (
    _preset(
        "b4-default",
        "B4 Default (RQ1 v1)",
        "Balanced B4 policy with standard audit cadence (every 3 windows) and 60/20/20 label pool split.",
    ),
    _preset(
        "b4-conservative",
        "B4 Conservative (RQ1 v1)",
        "Higher harm threshold and stricter Gate gain to reduce unnecessary retraining.",
        audit={"every_n_windows": 4, "first_round_rows": 96, "second_round_rows": 128},
        thresholds={"delta_keep": 0.03, "delta_harm": 0.09, "tau_disagree": 0.06, "min_positive_labels": 2},
        gate={"minimum_primary_improvement": 0.02},
    ),
    _preset(
        "b4-high-audit",
        "B4 High Audit (RQ1 v1)",
        "Audits every window with larger verify pool for rapid drift detection.",
        audit={"every_n_windows": 1, "first_round_rows": 128, "second_round_rows": 128},
        thresholds={"delta_keep": 0.015, "delta_harm": 0.05, "tau_disagree": 0.04, "min_positive_labels": 1},
        label_budget={"pool_percent": {"verify": 70, "train": 15, "gate": 15}},
    ),
    _preset(
        "b4-low-budget",
        "B4 Low Budget (RQ1 v1)",
        "Reduces verification frequency and round sizes to minimize label cost.",
        audit={"every_n_windows": 5, "first_round_rows": 64, "second_round_rows": 64},
        label_budget={"collection_percent": 100},
    ),
)


def list_templates():
    return [deepcopy(item) for item in RQ1_TEMPLATES]


def get_template(template_id):
    for item in RQ1_TEMPLATES:
        if item["id"] == template_id:
            return deepcopy(item)
    return None


"""Which inputs each CT or Replay feature needs. One table, shared by validate, preview and the Web."""

# Input code -> where it comes from. The codes are the stable names the API and the Web show.
INPUTS = {
    "policy_published": "A published policy revision for the Project",
    "run_limits": "Row, window, prediction and wall-clock limits on the scenario",
    "champion_serving": "An active Champion Deployment that answers Predict",
    "input_schema_match": "Dataset features equal the Version input schema",
    "class_mapping_match": "Dataset label values map to the Version class mapping",
    "dataset_replay": "A ready dataset with a replay split and an event order",
    "dataset_labels": "Labels for the replay rows, with label-arrival time or a delay rule",
    "champion_probability": "The Version returns a calibrated positive-class probability",
    "threshold": "A decision threshold from the Version calibration",
    "dataset_reference": "A labeled reference split",
    "dataset_calibration": "A labeled calibration split with both classes",
    "baseline_computed": "Baseline job finished for the pinned Version",
    "label_budget": "Verify, train and gate label quota above zero",
    "recipe_published": "A published and dry-run training recipe",
    "dataset_train": "Initial train and validation splits",
    "compute_budget": "Training job and vCPU-second budget left",
    "dataset_gate_holdout": "Historical holdout split for the gate guardrails",
    "deploy_permission": "The owner allows this Project to switch traffic",
    "previous_deployment_healthy": "The Champion being replaced is ready, for rollback",
}

FEATURES = ("replay", "quality", "decision", "retrain", "gate", "cutover")

# Feature -> own inputs. "feature:x" means the feature needs x to be unblocked first.
RULES = {
    "replay": (
        "policy_published", "run_limits", "champion_serving", "input_schema_match", "class_mapping_match",
        "dataset_replay",
    ),
    "quality": (
        "feature:replay", "champion_probability", "threshold", "dataset_reference", "dataset_calibration",
        "baseline_computed",
    ),
    "decision": ("feature:quality", "dataset_labels", "label_budget"),
    "retrain": ("feature:decision", "recipe_published", "dataset_train", "compute_budget"),
    "gate": ("feature:retrain", "dataset_gate_holdout"),
    "cutover": ("feature:gate", "deploy_permission", "previous_deployment_healthy"),
}


# What each scenario execution_mode asks for. record_only never trains, so retrain, gate and cutover are not
# requested and are not reported as blocked. Replay never switches traffic.
REQUESTED = {
    "record_only": ("replay", "quality", "decision"),
    "candidate_only": ("replay", "quality", "decision", "retrain", "gate"),
    "live": FEATURES,
}


def blocked(available, requested=FEATURES):
    """Return {feature: [missing input codes]} for the requested features.

    A feature blocked by another lists blocked_by_<feature>.
    """
    available = set(available)
    result = {}
    for feature in FEATURES:
        missing = []
        for name in RULES[feature]:
            if name.startswith("feature:"):
                if (upstream := name.removeprefix("feature:")) in result:
                    missing.append(f"blocked_by_{upstream}")
            elif name not in available:
                missing.append(name)
        if missing:
            result[feature] = missing
    return {feature: missing for feature, missing in result.items() if feature in requested}

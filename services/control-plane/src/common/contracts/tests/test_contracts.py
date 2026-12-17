"""Contract tests for the self-service CT and Replay schemas, DTOs and examples (P0).

Pure Python: no database, network or Django models. The reference cases read repo files that exist only in a full
checkout and skip otherwise.
"""

import json
import math
from datetime import UTC, datetime
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator

from common.contracts import conditions, validator
from ct_statistics import canonical_json, pool_and_rank

ROOT = Path(__file__).resolve().parents[2] / "contracts"
EXAMPLES = ROOT / "examples" / "v1"
REPO = Path(__file__).resolve().parents[6]
MODELS = ("baf-mlp", "diabetes-logreg", "bank-marketing-hgb")
FILES = {
    "dataset": "dataset", "ct.policy": "policy", "training.recipe": "recipe",
    "replay.scenario": "scenario", "replay.report": "report",
}


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def valid_example(kind, model):
    return load(EXAMPLES / "valid" / f"{FILES[kind]}.{model}.json")


def invalid_cases(name):
    return load(EXAMPLES / "invalid" / f"{name}.json")


def case_ids(name):
    return [case["case"] for case in invalid_cases(name)]


def test_every_schema_is_valid_draft_2020_12():
    paths = sorted((ROOT / "schemas" / "v1").glob("*.schema.json"))
    assert {p.name for p in paths} == {
        "common.schema.json", "api.schema.json", *(f"{n}.schema.json" for n in FILES.values()),
    }
    for path in paths:
        Draft202012Validator.check_schema(load(path))


@pytest.mark.parametrize("model", MODELS)
@pytest.mark.parametrize("kind", FILES)
def test_valid_example_passes(kind, model):
    result = validator.validate(valid_example(kind, model))
    assert result.errors == []
    assert result.valid


@pytest.mark.parametrize("metric", ["balanced_accuracy", "average_precision"])
def test_policy_accepts_supported_gate_metrics(metric):
    document = valid_example("ct.policy", "bank-marketing-hgb")
    document["gate"]["metric"] = metric
    assert validator.validate(document).valid


@pytest.mark.parametrize("metric", ["roc_auc", "f1", "error_rate"])
def test_policy_rejects_unsupported_gate_metrics(metric):
    document = valid_example("ct.policy", "bank-marketing-hgb")
    document["gate"]["metric"] = metric
    issue, = validator.validate(document).errors
    assert (issue.code, issue.path) == ("invalid_value", "/gate/metric")
    assert "balanced_accuracy" in issue.message and "average_precision" in issue.message


@pytest.mark.parametrize("kind", FILES)
def test_invalid_examples_report_the_expected_issue(kind):
    cases = invalid_cases(FILES[kind])
    assert len(cases) >= 4
    for case in cases:
        result = validator.validate(case["document"], kind=kind)
        assert not result.valid, case["case"]
        found = {(issue.code, issue.path) for issue in result.errors}
        for expected in case["expect"]:
            assert (expected["code"], expected["path"]) in found, (case["case"], sorted(found))


def test_invalid_examples_cover_every_forbidden_class():
    codes = {
        expected["code"]
        for name in FILES.values() for case in invalid_cases(name) for expected in case["expect"]
    }
    assert {"forbidden_path", "forbidden_uri", "forbidden_secret", "forbidden_command"} <= codes
    assert {"missing_field", "unknown_field", "invalid_value", "invalid_format", "out_of_range"} <= codes


@pytest.mark.parametrize(
    ("text", "bad"),
    [
        ('{"a": 1, "a": 2}', "duplicate"),
        ('{"a": NaN}', "non-finite"),
        ('{"a": Infinity}', "non-finite"),
        ("[1, 2]", "object"),
        ('{"a": ', "JSON"),
        ("x" * (validator.MAX_JSON_BYTES + 1), "large"),
        ("[" * 40 + "]" * 40, "deep"),
        ('{"a": {"b": {"c": ' + '{"d": ' * 12 + "1" + "}" * 12 + "}}}", "deep"),
    ],
)
def test_json_entry_rejects_ambiguous_documents(text, bad):
    with pytest.raises(validator.ContractError, match=bad):
        validator.load_json(text)


def test_form_and_json_input_share_one_result():
    document = valid_example("ct.policy", "bank-marketing-hgb")
    from_json = validator.load_json(json.dumps(document, indent=2))
    assert validator.validate(from_json) == validator.validate(document)
    assert validator.checksum(from_json) == validator.checksum(document)


def test_checksum_is_canonical_and_ignores_key_order():
    document = valid_example("ct.policy", "baf-mlp")
    shuffled = dict(reversed(list(document.items())))
    assert validator.checksum(shuffled) == validator.checksum(document)
    assert len(validator.checksum(document)) == 64


@pytest.mark.parametrize(
    ("value", "code"),
    [
        ("/etc/passwd", "forbidden_path"),
        ("..\\secrets", "forbidden_path"),
        ("C:\\Users\\x\\data.csv", "forbidden_path"),
        ("~/data.csv", "forbidden_path"),
        ("s3://bucket/key", "forbidden_uri"),
        ("https://example.com/a.csv", "forbidden_uri"),
        ("file:///etc/hosts", "forbidden_uri"),
        ("data:text/csv;base64,AAAA", "forbidden_uri"),
        ("AKIAABCDEFGHIJKLMNOP", "forbidden_secret"),
        ("-----BEGIN PRIVATE KEY-----", "forbidden_secret"),
        ("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefghij", "forbidden_secret"),
        ("rm -rf data", "forbidden_command"),
        ("a; b", "forbidden_command"),
        ("$(id)", "forbidden_command"),
        ("a | b", "forbidden_command"),
        ("python train.py", "forbidden_command"),
    ],
)
def test_forbidden_content_is_classified(value, code):
    assert validator.forbidden({"entrypoint": value}) == [("/entrypoint", code)]


def test_forbidden_scan_covers_keys_and_nesting():
    assert validator.forbidden({"hyperparameters": {"api_key": 1}}) == [("/hyperparameters/api_key", "forbidden_secret")]
    assert validator.forbidden({"a": [{"b": "s3://x/y"}]}) == [("/a/0/b", "forbidden_uri")]


def test_text_fields_allow_slashes_but_not_uris_or_secrets():
    assert validator.forbidden({"title": "Yes/no campaign", "description": "a; b"}) == []
    assert validator.forbidden({"description": "see https://example.com"}) == [("/description", "forbidden_uri")]
    assert validator.forbidden({"description": "password=hunter2hunter2"}) == [("/description", "forbidden_secret")]


def test_safe_values_pass_the_scan():
    safe = {"column": "emp.var.rate", "at": "2020-01-01T00:00:00Z", "id": "3b9a1d84-2c1e-4c1b-9d6b-1d0c1f1f2a11"}
    assert validator.forbidden(safe) == []


def test_schema_version_is_checked_per_kind():
    document = valid_example("dataset", "bank-marketing-hgb")
    assert [i.code for i in validator.validate({**document, "schema_version": 2}).errors] == ["unsupported_version"]
    assert [i.code for i in validator.validate({"kind": "other", "schema_version": 1}).errors] == ["unknown_kind"]
    assert [i.code for i in validator.validate({"schema_version": 1}).errors] == ["unknown_kind"]


def test_scenario_event_time_must_end_before_now():
    document = valid_example("replay.scenario", "bank-marketing-hgb")
    assert validator.validate(document, now=datetime(2026, 12, 15, tzinfo=UTC)).valid
    future = {**document, "event_clock": {**document["event_clock"], "start_at": "2030-01-01T00:00:00Z"}}
    result = validator.validate(future, now=datetime(2026, 12, 15, tzinfo=UTC))
    assert [(i.code, i.path) for i in result.errors] == [("event_time_in_future", "/event_clock/start_at")]


@pytest.mark.parametrize("model", MODELS)
def test_exported_policy_must_be_rebound_before_publish(model):
    document = valid_example("ct.policy", model)
    exported = {**document, "bindings": {key: None for key in document["bindings"]}}
    assert validator.validate(exported).valid
    assert validator.unbound(exported) == sorted(document["bindings"])
    assert validator.unbound(document) == []


@pytest.mark.parametrize("model", MODELS)
def test_scenario_and_policy_bindings_agree(model):
    scenario, policy = valid_example("replay.scenario", model), valid_example("ct.policy", model)
    assert scenario["bindings"]["champion_version_id"] == policy["bindings"]["champion_version_id"]
    assert scenario["bindings"]["dataset_id"] == policy["bindings"]["dataset_id"]
    assert scenario["seed"] == policy["seed"]


@pytest.mark.parametrize("model", MODELS)
def test_recipe_outputs_follow_the_flavor_contract(model):
    recipe = valid_example("training.recipe", model)
    outputs = recipe["outputs"]
    if recipe["flavor"] == "pytorch":
        assert outputs["model"] == "model.pt" and outputs["transformer"] == "preprocessor.skops"
        assert recipe["calibration"] == {"method": "temperature", "score_source": "raw_logit"}
    else:
        assert outputs["model"] == "model.joblib" and "transformer" not in outputs
        assert recipe["calibration"]["method"] == "platt"
    assert len(set(outputs.values())) == len(outputs)


def test_every_example_recipe_uses_a_score_source_serving_supports():
    for model in MODELS:
        recipe = valid_example("training.recipe", model)
        assert recipe["calibration"]["score_source"] in validator.SERVING_SCORE_SOURCES
        assert validator.validate(recipe).warnings == []
    assert valid_example("training.recipe", "bank-marketing-hgb")["algorithm"] == "hist_gradient_boosting"


def test_random_forest_recipe_supports_predict_proba_logit():
    recipe = valid_example("training.recipe", "bank-marketing-hgb")
    recipe = {**recipe, "algorithm": "random_forest", "calibration": {"method": "platt", "score_source": "predict_proba_logit"}}
    result = validator.validate(recipe)
    assert result.valid
    assert result.warnings == []


@pytest.mark.parametrize("model", MODELS)
def test_dataset_splits_cover_the_replay_conditions(model):
    purposes = {split["purpose"] for split in valid_example("dataset", model)["splits"]}
    assert {"initial_train", "validation", "calibration", "reference", "historical_holdout", "replay"} <= purposes


def test_published_revisions_are_immutable():
    assert [validator.editable(s) for s in ("draft", "validated", "published", "superseded")] == [True, True, False, False]
    revision = load(EXAMPLES / "dto" / "valid.json")["ConfigRevision"]
    assert revision["state"] == "published" and revision["immutable"] is True
    error = load(EXAMPLES / "dto" / "valid.json")["ErrorResponse"]
    assert error["code"] == "revision_immutable"


@pytest.mark.parametrize("model", MODELS)
def test_record_only_scenarios_create_no_jobs(model):
    scenario, report = valid_example("replay.scenario", model), valid_example("replay.report", model)
    assert scenario["execution_mode"] == report["execution_mode"] == "record_only"
    assert report["cost"]["training_jobs"] == 0 and report["cost"]["vcpu_seconds"] == 0
    asked = conditions.REQUESTED["record_only"]
    assert set(conditions.blocked(set(), requested=asked)) == set(asked) == {"replay", "quality", "decision"}
    no_training = set(conditions.INPUTS) - {"recipe_published", "compute_budget", "dataset_train"}
    assert conditions.blocked(no_training, requested=asked) == {}
    assert set(conditions.blocked(no_training)) == {"retrain", "gate", "cutover"}


def test_candidate_only_never_requests_a_cutover():
    assert "cutover" not in conditions.REQUESTED["candidate_only"]
    assert set(conditions.REQUESTED["live"]) == set(conditions.FEATURES)


def test_run_again_gets_a_fresh_execution():
    session = load(EXAMPLES / "dto" / "valid.json")["ReplaySessionView"]
    assert session["execution"]["sample_id_scope"] == "session"
    assert session["execution"]["episode_key"] == f"replay-{session['id']}"
    assert session["run_number"] > 1 and session["rerun_of_session_id"] != session["id"]
    create = load(EXAMPLES / "dto" / "valid.json")["ReplaySessionCreateRequest"]
    assert set(create) == {"scenario_id", "mode", "rerun_of_session_id"}


@pytest.mark.parametrize("model", MODELS)
def test_report_separates_simulation_from_live(model):
    report = valid_example("replay.report", model)
    assert report["origin"] == "simulation"
    assert report["label_source"] in {"user_supplied", "sealed_evaluator"}
    assert {w["decision"] for w in report["windows"]} <= {"hold", "retrain", "pending", "none"}
    assert report["recovery"]["status"] in {"measured", "not_enough_windows", "not_applicable", "censored"}


# --- DTOs for P1-P3 ---------------------------------------------------------------------------------------------


def test_dto_examples_cover_every_definition():
    dtos = load(EXAMPLES / "dto" / "valid.json")
    names = set(validator.dto_names())
    assert names <= set(dtos), sorted(names - set(dtos))
    for name, payload in dtos.items():
        result = validator.validate_dto(name, payload)
        assert result.errors == [], (name, result.errors)


def test_dto_invalid_examples():
    cases = load(EXAMPLES / "dto" / "invalid.json")
    assert len(cases) >= 6
    for case in cases:
        result = validator.validate_dto(case["dto"], case["payload"])
        assert not result.valid, case["case"]
        found = {(issue.code, issue.path) for issue in result.errors}
        for expected in case["expect"]:
            assert (expected["code"], expected["path"]) in found, (case["case"], sorted(found))


def test_requests_never_carry_uris_or_paths():
    # Server-minted upload URLs exist only in responses.
    request_names = [n for n in validator.dto_names() if n.endswith("Request")]
    assert request_names
    for name in request_names:
        text = json.dumps(load(ROOT / "schemas" / "v1" / "api.schema.json")["$defs"][name])
        assert '"format": "uri"' not in text and "url" not in text.lower()


def test_replay_session_states_match_the_live_model():
    session = validator.dto_names()
    assert "ReplaySessionView" in session
    schema = load(ROOT / "schemas" / "v1" / "api.schema.json")["$defs"]["ReplaySessionView"]
    assert set(schema["properties"]["state"]["enum"]) == {
        "ready", "running", "pausing", "paused", "stopping", "stopped", "completed", "failed",
    }
    assert set(schema["properties"]["allowed_actions"]["items"]["enum"]) == {
        "start", "pause", "resume", "advance", "stop",
    }


# --- Conditions -------------------------------------------------------------------------------------------------


def test_condition_table_blocks_each_feature_separately():
    everything = set(conditions.INPUTS)
    assert conditions.blocked(everything) == {}
    no_recipe = conditions.blocked(everything - {"recipe_published"})
    assert set(no_recipe) == {"retrain", "gate", "cutover"}
    assert no_recipe["retrain"] == ["recipe_published"]
    assert "replay" not in no_recipe and "quality" not in no_recipe and "decision" not in no_recipe


def test_replay_runs_without_a_recipe_or_labels_for_retraining():
    available = set(conditions.INPUTS) - {"recipe_published", "dataset_train", "compute_budget", "dataset_gate_holdout"}
    assert "replay" not in conditions.blocked(available)
    assert "decision" not in conditions.blocked(available)


def test_missing_probability_blocks_quality_but_not_replay_listing():
    blocked = conditions.blocked(set(conditions.INPUTS) - {"champion_probability"})
    assert "quality" in blocked and "decision" in blocked and "retrain" in blocked
    assert "replay" not in blocked


def test_nothing_available_blocks_everything_with_reasons():
    blocked = conditions.blocked(set())
    assert set(blocked) == set(conditions.FEATURES)
    assert all(blocked[feature] for feature in blocked)


def test_every_condition_input_is_documented_once():
    assert len(conditions.INPUTS) == len(set(conditions.INPUTS))
    used = {name for rule in conditions.RULES.values() for name in rule if not name.startswith("feature:")}
    assert used <= set(conditions.INPUTS)


# --- Quota formula and the RQ1 reference case --------------------------------------------------------------------


@pytest.mark.parametrize(
    ("model", "rows", "expected"),
    [
        ("diabetes-logreg", 3314, {"verify": 896, "train": 220, "gate": 330}),
        ("baf-mlp", 41001, {"verify": 3072, "train": 550, "gate": 990}),
    ],
)
def test_nominal_quota_reproduces_the_rq1_pilot(model, rows, expected):
    policy = valid_example("ct.policy", model)
    windows = math.ceil(rows / policy["window"]["size_rows"])
    assert validator.nominal_quota(policy, windows) == expected


LOCK = REPO / "replay" / "pilot-config.lock.json"
needs_repo = pytest.mark.skipif(not LOCK.is_file(), reason="needs the full repository checkout")


@needs_repo
def test_rq1_reference_case_is_pinned_to_the_pilot_lock():
    lock = load(LOCK)
    stated = lock.pop("lock_sha256")
    assert stated == "6f46e48efcc0f63b69c7ff5708af22d5034fb14ce8add32cc137da8e91de95cc"
    import hashlib
    assert hashlib.sha256(canonical_json(lock)).hexdigest() == stated
    reference = load(EXAMPLES / "reference" / "rq1-diabetes-s0-1701.json")
    assert reference["pilot_lock_sha256"] == stated
    assert reference["design_sha256"] == lock["design_sha256"]
    nominal = lock["models"]["diabetes-logreg"]["nominal_pilot_quota_by_seed"]["1701"]
    assert reference["expected"]["quota"] == {k: nominal[k] for k in ("verify", "train", "gate")}
    assert reference["expected"]["quota_total"] == nominal["total"]


@needs_repo
def test_rq1_reference_pool_assignment_is_stable():
    reference = load(EXAMPLES / "reference" / "rq1-diabetes-s0-1701.json")
    percent = load(LOCK)["pool_percent"]
    for item in reference["pool_assignments"]:
        pool, rank = pool_and_rank(reference["seed"], item["key"], percent)
        assert (pool, rank) == (item["pool"], item["rank"]), item["key"]


@needs_repo
@pytest.mark.parametrize("model", ["baf-mlp", "diabetes-logreg"])
def test_rq1_examples_match_the_locked_policy(model):
    lock = load(LOCK)
    locked = lock["models"][model]
    policy = valid_example("ct.policy", model)
    assert policy["window"]["size_rows"] == locked["window_size"]
    assert policy["audit"] == {"every_n_windows": locked["audit_k"], "first_round_rows": locked["m1"],
                               "second_round_rows": locked["m2"]}
    assert policy["thresholds"] == {k: locked[k] for k in ("delta_keep", "delta_harm", "tau_disagree",
                                                           "min_positive_labels")}
    assert (policy["retrain"]["min_rows"], policy["retrain"]["min_positives"]) == (
        locked["retrain"]["rows"], locked["retrain"]["positives"])
    assert policy["gate"]["metric"] == locked["gate"]["metric"]
    assert (policy["gate"]["min_rows"], policy["gate"]["min_positives"]) == (locked["gate"]["rows"],
                                                                             locked["gate"]["positives"])
    assert policy["gate"]["minimum_primary_improvement"] == lock["gate"]["minimum_primary_improvement"]
    assert policy["label_budget"]["pool_percent"] == lock["pool_percent"]
    assert policy["label_budget"]["collection_percent"] == lock["collection_quota_percent"]


@needs_repo
@pytest.mark.parametrize("model", ["baf-mlp", "diabetes-logreg"])
def test_rq1_dataset_examples_match_the_training_schema(model):
    schema = load(REPO / "models" / model / "training" / "feature_schema.json")
    features = valid_example("dataset", model)["columns"]["features"]
    assert features == {
        "order": schema["feature_order"], "numeric": schema["numeric_features"],
        "categorical": schema["categorical_features"],
    }


@needs_repo
def test_third_model_dataset_matches_its_source_manifest():
    source = load(REPO / "models" / "bank-marketing-hgb" / "data-source.json")
    dataset = valid_example("dataset", "bank-marketing-hgb")
    columns = dataset["columns"]
    assert source["license"] == "CC-BY-4.0" and len(source["sha256"]) == 64
    assert dataset["format"]["delimiter"] == source["delimiter"]
    assert sorted([*columns["features"]["order"], *columns["ignore"], columns["label"]["name"]]) == sorted(source["columns"])
    assert source["ignore"] == columns["ignore"] and source["label"]["column"] == columns["label"]["name"]
    assert dataset["source"]["type"] == "upload"
    assert source["rows"] == dataset["limits"]["max_rows"]
    schema = load(REPO / "models" / "bank-marketing-hgb" / "feature_schema.json")
    assert schema == {
        "feature_order": columns["features"]["order"], "numeric_features": columns["features"]["numeric"],
        "categorical_features": columns["features"]["categorical"],
    }


def test_recipe_accepts_predict_proba_sklearn_and_gpu_pytorch():
    rf = valid_example("training.recipe", "bank-marketing-hgb")
    rf["algorithm"] = "random_forest"
    rf["calibration"] = {"method": "platt", "score_source": "predict_proba_logit"}
    rf["resources"] = {"cpu_profile": "small", "max_runtime_seconds": 900, "accelerator_type": "none", "accelerator_model": ""}
    rf["outputs"]["transformer"] = "preprocessor.skops"
    assert validator.validate(rf, kind="training.recipe").valid

    pt = valid_example("training.recipe", "baf-mlp")
    pt["resources"] = {"cpu_profile": "large", "max_runtime_seconds": 1800, "accelerator_type": "gpu", "accelerator_model": "a10g"}
    assert validator.validate(pt, kind="training.recipe").valid


def test_recipe_rejects_invalid_accelerator_combinations():
    rf = valid_example("training.recipe", "bank-marketing-hgb")
    rf["resources"]["accelerator_type"] = "gpu"
    result = validator.validate(rf, kind="training.recipe")
    assert not result.valid
    assert ("invalid_value", "/resources/accelerator_type") in {(i.code, i.path) for i in result.errors}

    pt = valid_example("training.recipe", "baf-mlp")
    pt["resources"]["accelerator_type"] = "none"
    pt["resources"]["accelerator_model"] = "t4"
    result = validator.validate(pt, kind="training.recipe")
    assert not result.valid
    assert ("conflicting_field", "/resources/accelerator_model") in {(i.code, i.path) for i in result.errors}

import json
from pathlib import Path

import pytest
from src.mlops_input_rules import read_rules, validate
from src.image_build import write_build_context


def schema(tmp_path, rules):
    folder = tmp_path / "model"
    folder.mkdir(exist_ok=True)
    path = folder / "input_schema.json"
    path.write_text(json.dumps({"properties": {"days": {}, "code": {}}, "x-mlops-rules": rules}))
    return path


def test_packaged_rules(tmp_path):
    path = schema(tmp_path, {"days": {"type": "integer", "min": 1, "max": 53},
                             "code": {"type": "string", "enum": ["a"], "nullable": True}})
    rules = read_rules(path)
    assert not validate(rules, {"days": 53.0, "code": None})
    assert not validate(rules, {"days": 1})
    assert validate(rules, {"days": 0, "code": "private", "extra": 4}) == [
        {"column": "days", "reason": "below_min"},
        {"column": "code", "reason": "unknown_level"},
        {"column": "*", "reason": "unexpected_columns"},
    ]
    assert validate(rules, {}) == [{"column": "days", "reason": "missing"}]
    for value in (None, True, "2", 1.2, 10**400, float("nan"), float("inf"), -float("inf"), 54):
        assert validate(rules, {"days": value})
    write_build_context(tmp_path, "base", "", print)
    assert (tmp_path / "mlops_input_rules.py").exists()
    assert "MLOPS_HAS_INPUT_RULES=1" in (tmp_path / "Dockerfile").read_text()
    path.write_text('{"properties": {"days": {}}}')
    assert read_rules(path) is None
    write_build_context(tmp_path, "base", "", print)
    assert "INPUT_RULES" not in (tmp_path / "Dockerfile").read_text()


@pytest.mark.parametrize("rule", [
    {}, {"type": "bad"}, {"type": "number", "min": True}, {"type": "number", "max": float("nan")},
    {"type": "string", "min": 1}, {"type": "integer", "min": 3, "max": 2},
    {"type": "boolean", "enum": [1]}, {"type": "number", "nullable": 0}, {"type": "string", "enum": []},
    {"type": "integer", "minimum": 1},
])
def test_build_rejects_bad_rules(tmp_path, rule):
    schema(tmp_path, {"days": rule})
    with pytest.raises(ValueError, match="input_schema"):
        write_build_context(tmp_path, "base", "", print)


@pytest.mark.parametrize("content", [
    b'{"x-mlops-rules":',
    b'{"x-mlops-rules": {}, "x-mlops-rules": {}}',
    b'{"properties":{"x":{}},"x-mlops-rules":{"z":{"type":"integer"}}}',
    b'{"properties":{"x":{}},"x-mlops-rules":{"x":{"type":"string","enum":["' + b'a' * 16384 + b'"]}}}',
], ids=["truncated", "duplicate", "unknown", "oversize"])
def test_invalid_files(tmp_path, content):
    path = tmp_path / "input_schema.json"
    path.write_bytes(content)
    with pytest.raises(ValueError, match="input_schema"):
        read_rules(path)


def test_diabetes_sample_keeps_the_recipe_schema_and_has_no_observed_count_cap():
    folder = Path(__file__).resolve().parents[3] / "models/diabetes-logreg/artifacts"
    path = folder / "input_schema.rules.json"
    schema = json.loads(path.read_bytes())
    rules = schema.pop("x-mlops-rules")
    assert schema == json.loads((folder / "input_schema.json").read_bytes())
    assert len(rules) == 20 and rules.keys() == schema["properties"].keys()
    features = {key: rule.get("enum", [1])[0] for key, rule in rules.items()}
    features["num_lab_procedures"] = 10000
    contract = read_rules(path)
    assert not validate(contract, features)
    features.update(time_in_hospital=15, gender="unlisted")
    assert validate(contract, features) == [
        {"column": "time_in_hospital", "reason": "above_max"},
        {"column": "gender", "reason": "unknown_level"},
    ]


def test_signature_inputs_and_partial_rules(tmp_path):
    path = tmp_path / "input_schema.json"
    path.write_text(json.dumps({
        "inputs": [{"name": "x"}, {"name": "other"}],
        "x-mlops-rules": {"x": {"type": "number", "min": 0}},
    }))
    rules = read_rules(path)
    assert not validate(rules, {"x": 2.5, "other": "kept"})
    assert validate(rules, {"x": False}) == [{"column": "x", "reason": "invalid_type"}]

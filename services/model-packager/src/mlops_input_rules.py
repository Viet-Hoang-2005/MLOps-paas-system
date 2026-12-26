"""Opt-in raw feature checks shared by the packager and both serving engines."""

import json
import math

MAX_BYTES = 4 * 1024 * 1024
KEY = "x-mlops-rules"


def _unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Duplicate input_schema.json key.")
    return obj


def _matches(value, kind):
    if kind == "boolean":
        return isinstance(value, bool)
    if kind == "string":
        return isinstance(value, str)
    try:
        if type(value) not in (int, float) or not math.isfinite(value):
            return False
    except OverflowError:
        return False
    return kind == "number" or value.is_integer()


def _check_rule(rule):
    if not isinstance(rule, dict) or rule.keys() - {"type", "nullable", "min", "max", "enum"}:
        return False
    kind = rule.get("type")
    if kind not in ("integer", "number", "string", "boolean") or not isinstance(rule.get("nullable", False), bool):
        return False
    for key in ("min", "max"):
        if key in rule and (kind not in ("number", "integer") or not _matches(rule[key], kind)):
            return False
    if "min" in rule and "max" in rule and rule["min"] > rule["max"]:
        return False
    if "enum" in rule:
        levels = rule["enum"]
        if not isinstance(levels, list) or not levels or any(_reason(rule, v, check_enum=False) for v in levels):
            return False
    return True


def read_rules(path):
    with path.open("rb") as stream:
        raw = stream.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ValueError("input_schema.json exceeds 4 MiB.")
    try:
        schema = json.loads(raw, object_pairs_hook=_unique)
    except (ValueError, RecursionError):
        raise ValueError("Invalid or duplicate keys in input_schema.json.") from None
    if not isinstance(schema, dict) or KEY not in schema:
        return None
    rules = schema[KEY]
    if len(json.dumps(rules, separators=(",", ":"))) > 16 * 1024:
        raise ValueError("input_schema.json rules exceed 16 KiB.")
    columns = schema.get("properties")
    if "inputs" in schema:
        inputs = schema["inputs"]
        if not isinstance(inputs, list) or any(
            not isinstance(i, dict) or not isinstance(i.get("name"), str) for i in inputs
        ):
            raise ValueError("Invalid input_schema.json inputs.")
        columns = {i["name"]: i for i in inputs}
    if not isinstance(columns, dict) or not isinstance(rules, dict) or not rules or rules.keys() - columns.keys():
        raise ValueError("input_schema.json requires x-mlops-rules for known columns.")
    for name, rule in rules.items():
        if not name or not _check_rule(rule):
            raise ValueError(f"Invalid input_schema.json rule for column {name!r}.")
    return {name: rules.get(name) for name in columns}


def _reason(rule, value, *, check_enum=True):
    if not _matches(value, rule["type"]):
        return "invalid_type"
    if "min" in rule and value < rule["min"]:
        return "below_min"
    if "max" in rule and value > rule["max"]:
        return "above_max"
    if check_enum and "enum" in rule and value not in rule["enum"]:
        return "unknown_level"
    return None


def validate(contract, features):
    if not isinstance(features, dict):
        return [{"column": "*", "reason": "expected_record"}]
    errors = []
    for name, rule in contract.items():
        if rule is None:
            continue
        value = features.get(name)
        if value is None and rule.get("nullable"):
            features[name] = None
            continue
        reason = "missing" if value is None else _reason(rule, value)
        if reason:
            errors.append({"column": name, "reason": reason})
    if features.keys() - contract.keys():
        errors.append({"column": "*", "reason": "unexpected_columns"})
    return errors

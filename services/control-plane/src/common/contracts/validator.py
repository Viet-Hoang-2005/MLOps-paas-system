"""The one validator for self-service CT and Replay documents.

Form input and JSON input both become a dict and go through validate(). Nothing here reads files, storage or the
database, so it runs the same in the API, in a Celery task and in tests.
"""

import hashlib
import json
import math
import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from functools import lru_cache
from pathlib import Path

from jsonschema import Draft202012Validator
from referencing import Registry, Resource

from ct_statistics import canonical_json

SCHEMA_VERSION = 1
SCHEMA_DIR = Path(__file__).parent / "schemas" / f"v{SCHEMA_VERSION}"
BASE = f"https://contracts.mlops-paas.internal/v{SCHEMA_VERSION}/"
FILES = {
    "dataset": "dataset", "ct.policy": "policy", "training.recipe": "recipe", "replay.scenario": "scenario",
    "replay.report": "report",
}
KINDS = tuple(FILES)
MAX_JSON_BYTES = 256 * 1024
MAX_DEPTH = 12
# Score sources the packager and the serving images accept today. Anything else validates but warns.
SERVING_SCORE_SOURCES = ("decision_function", "raw_logit", "predict_proba_logit")
# A published revision never changes. An edit starts a new draft that points at it as parent.
IMMUTABLE_STATES = ("published", "superseded")


class ContractError(ValueError):
    pass


@dataclass(frozen=True)
class Issue:
    code: str
    path: str
    message: str


@dataclass
class Result:
    errors: list[Issue] = field(default_factory=list)
    warnings: list[Issue] = field(default_factory=list)

    @property
    def valid(self):
        return not self.errors


# --- JSON entry ------------------------------------------------------------------------------------------------


def _object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ContractError("JSON has a duplicate key.")
        result[key] = value
    return result


def _constant(name):
    raise ContractError(f"JSON has a non-finite number ({name}).")


def _depth(value, level=1):
    if level > MAX_DEPTH:
        raise ContractError("JSON is too deep.")
    for item in value.values() if isinstance(value, dict) else value if isinstance(value, list) else ():
        _depth(item, level + 1)


def load_json(text):
    """Parse raw JSON text from the editor or an import. Rejects anything a form could not have produced."""
    raw = text.encode() if isinstance(text, str) else bytes(text)
    if len(raw) > MAX_JSON_BYTES:
        raise ContractError("JSON is too large.")
    try:
        value = json.loads(raw.decode("utf-8"), object_pairs_hook=_object, parse_constant=_constant)
    except RecursionError:
        raise ContractError("JSON is too deep.") from None
    except (ValueError, UnicodeDecodeError) as exc:
        if isinstance(exc, ContractError):
            raise
        raise ContractError("The text is not valid JSON.") from None
    _depth(value)
    if not isinstance(value, dict):
        raise ContractError("The document must be a JSON object.")
    return value


def checksum(document):
    return hashlib.sha256(canonical_json(document)).hexdigest()


# --- Forbidden content -----------------------------------------------------------------------------------------

# Display text. Slashes and punctuation are fine here because the value is only shown, never opened or run.
TEXT_KEYS = frozenset({"title", "description", "positive", "negative", "message", "hint"})
LITERAL_KEYS = frozenset({"delimiter"})  # enum-constrained separators such as ";" or "|"

SECRET_KEY = re.compile(r"(?i)(secret|passw(or)?d|token|api[_-]?key|credential|private[_-]?key|authorization|access[_-]?key)")
SECRET_VALUE = (
    re.compile(r"AKIA[0-9A-Z]{16}"),
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    re.compile(r"eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}"),
    re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._~+/=-]{16,}"),
    re.compile(r"(?i)\b(password|passwd|secret|token|api[_-]?key|access[_-]?key)\b\s*[:=]\s*\S{6,}"),
)
URI = (
    re.compile(r"(?i)(^|[^A-Za-z0-9+.-])[a-z][a-z0-9+.-]{1,20}://"),
    re.compile(r"(?i)^(data|file|javascript|vbscript|mailto|blob):"),
)
PATH = (
    re.compile(r"[/\\]"),
    re.compile(r"^~"),
    re.compile(r"^[A-Za-z]:"),
    re.compile(r"(^|[/\\])\.\.($|[/\\])"),
)
COMMAND = (
    re.compile(r"[;|&`$<>\n\r]"),
    re.compile(
        r"(?i)^\s*(sudo\s+)?(rm|curl|wget|bash|sh|zsh|python3?|pip3?|nc|ncat|chmod|chown|kubectl|docker|aws|git|ssh|"
        r"scp|powershell|pwsh|cmd|eval|exec|cat|echo|export|apt|apt-get|npm|node)\s"
    ),
)


def _classify(value, text):
    if any(p.search(value) for p in SECRET_VALUE):
        return "forbidden_secret"
    if any(p.search(value) for p in URI):
        return "forbidden_uri"
    if text:
        return None
    if any(p.search(value) for p in PATH):
        return "forbidden_path"
    if any(p.search(value) for p in COMMAND):
        return "forbidden_command"
    return None


def _pointer(parts):
    return "".join("/" + str(p).replace("~", "~0").replace("/", "~1") for p in parts)


def forbidden(value, parts=(), key=None):
    """Scan keys and strings for secrets, URIs, paths and commands. Returns [(json_pointer, code)]."""
    found = []
    if isinstance(value, dict):
        for name, item in value.items():
            if SECRET_KEY.search(str(name)):
                found.append((_pointer((*parts, name)), "forbidden_secret"))
            else:
                found.extend(forbidden(item, (*parts, name), name))
    elif isinstance(value, list):
        for index, item in enumerate(value):
            found.extend(forbidden(item, (*parts, index), key))
    elif isinstance(value, str) and key not in LITERAL_KEYS:
        if code := _classify(value, key in TEXT_KEYS):
            found.append((_pointer(parts), code))
    return found


# --- JSON Schema -----------------------------------------------------------------------------------------------


@lru_cache(maxsize=1)
def _registry():
    resources = []
    for path in SCHEMA_DIR.glob("*.schema.json"):
        schema = json.loads(path.read_text(encoding="utf-8"))
        resources.append((schema["$id"], Resource.from_contents(schema)))
    return Registry().with_resources(resources)


@lru_cache(maxsize=None)
def _checker(ref):
    return Draft202012Validator({"$ref": BASE + ref}, registry=_registry())


CODES = {
    "required": "missing_field", "additionalProperties": "unknown_field", "type": "invalid_type",
    "enum": "invalid_value", "const": "invalid_value", "oneOf": "invalid_value", "anyOf": "invalid_value",
    "pattern": "invalid_format", "minLength": "invalid_format", "maxLength": "invalid_format",
    "propertyNames": "invalid_format", "uniqueItems": "duplicate_item",
}
RANGE = {
    "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minItems", "maxItems", "minProperties",
    "maxProperties", "multipleOf",
}


def _schema_issues(ref, document):
    issues = []
    for error in sorted(_checker(ref).iter_errors(document), key=lambda e: [str(p) for p in e.absolute_path]):
        base = list(error.absolute_path)
        keyword = error.validator
        if keyword == "required":
            issues.extend(
                Issue("missing_field", _pointer([*base, name]), f"{name} is required.")
                for name in error.validator_value if name not in error.instance
            )
        elif keyword == "additionalProperties" and error.validator_value is False:
            known = error.schema.get("properties", {})
            issues.extend(
                Issue("unknown_field", _pointer([*base, name]), f"{name} is not allowed here.")
                for name in error.instance if name not in known
            )
        else:
            code = "out_of_range" if keyword in RANGE else CODES.get(keyword, "invalid_value")
            issues.append(Issue(code, _pointer(base), error.message[:200]))
    return issues


# --- Semantic rules --------------------------------------------------------------------------------------------


def _at(code, path, message):
    return Issue(code, path, message)


def _dataset(doc):
    issues = []
    columns = doc["columns"]
    features = columns["features"]
    order, numeric, categorical = features["order"], set(features["numeric"]), set(features["categorical"])
    if numeric & categorical or numeric | categorical != set(order):
        issues.append(_at("feature_mismatch", "/columns/features", "numeric and categorical must split the order exactly."))
    label = columns["label"]
    if label["positive"] == label["negative"]:
        issues.append(_at("label_classes_equal", "/columns/label/negative", "Positive and negative must differ."))
    named = {"/columns/label/name": label["name"]}
    for key in ("sample_id", "event_time", "label_time"):
        if columns[key].get("name"):
            named[f"/columns/{key}/name"] = columns[key]["name"]
    for path, name in named.items():
        if name in order:
            issues.append(_at("column_conflict", path, f"{name} cannot also be a feature."))
    if label["name"] in columns["ignore"] or set(columns["ignore"]) & set(order):
        issues.append(_at("column_conflict", "/columns/ignore", "Ignored columns cannot be features or the label."))
    purposes = [split["purpose"] for split in doc["splits"]]
    if len(purposes) != len(set(purposes)):
        issues.append(_at("duplicate_purpose", "/splits", "Each purpose may appear once."))
    mode = columns["event_time"]["mode"]
    for index, split in enumerate(doc["splits"]):
        rule = split["rule"]
        kind = rule["type"]
        path = f"/splits/{index}/rule"
        if kind == "ordinal_range" and mode != "ordinal_column" or kind == "time_range" and mode != "timestamp_column":
            issues.append(_at("split_rule_unsupported", path, f"{kind} needs a matching event_time column."))
        if kind == "row_range" and rule["end"] <= rule["start"] or kind == "ordinal_range" and rule["to"] < rule["from"]:
            issues.append(_at("empty_range", path, "The range is empty."))
        if kind == "time_range" and rule["to_at"] <= rule["from_at"]:
            issues.append(_at("empty_range", path, "The range is empty."))
        hash_split = rule.get("hash_split")
        if hash_split and hash_split["percent_to"] <= hash_split["percent_from"]:
            issues.append(_at("empty_range", f"{path}/hash_split", "The hash range is empty."))
    return issues


def nominal_quota(policy, window_count):
    """Label quota the pilot design derives from the policy and the number of windows. Pool capacity caps it later."""
    audit, budget = policy["audit"], policy["label_budget"]
    due = math.ceil(window_count / audit["every_n_windows"])
    percent = budget["collection_percent"]
    return {
        "verify": (due + 1) * (audit["first_round_rows"] + audit["second_round_rows"]),
        "train": -(-policy["retrain"]["min_rows"] * percent // 100),
        "gate": -(-policy["gate"]["min_rows"] * percent // 100),
    }


def _policy(doc):
    issues = []
    budget = doc["label_budget"]
    if sum(budget["pool_percent"].values()) != 100:
        issues.append(_at("percent_sum", "/label_budget/pool_percent", "Pool percentages must add up to 100."))
    quota = budget["quota"]
    if quota["mode"] == "manual" and not 0 < quota["verify"] + quota["train"] + quota["gate"] <= 2147483647:
        issues.append(_at("quota_total", "/label_budget/quota", "Set a positive total quota up to 2147483647."))
    if doc["mode"] == "live" and "duration_seconds" not in doc["window"]:
        issues.append(_at("missing_field", "/window/duration_seconds", "Live mode needs a window duration."))
    for name, rule in (("retrain", doc["retrain"]), ("gate", doc["gate"])):
        if rule["min_positives"] > rule["min_rows"]:
            issues.append(_at("positives_exceed_rows", f"/{name}/min_positives", "Positives cannot exceed rows."))
    thresholds = doc["thresholds"]
    if thresholds["delta_keep"] > thresholds["delta_harm"]:
        issues.append(_at("threshold_order", "/thresholds/delta_keep", "delta_keep must not exceed delta_harm."))
    return issues


def _recipe(doc):
    issues = []
    flavor, outputs, calibration = doc["flavor"], doc["outputs"], doc["calibration"]
    expected = {"sklearn": ("platt", ".joblib"), "pytorch": ("temperature", ".pt")}[flavor]
    if calibration["method"] != expected[0]:
        issues.append(_at("calibration_mismatch", "/calibration/method", f"{flavor} uses {expected[0]} calibration."))
    if flavor == "pytorch" and calibration["score_source"] != "raw_logit":
        issues.append(_at("calibration_mismatch", "/calibration/score_source", "pytorch calibrates raw_logit."))
    if flavor == "sklearn" and calibration["score_source"] == "raw_logit":
        issues.append(_at("calibration_mismatch", "/calibration/score_source", "sklearn has no raw_logit."))
    if not outputs["model"].endswith(expected[1]):
        issues.append(_at("output_mismatch", "/outputs/model", f"{flavor} model file must end with {expected[1]}."))
    if flavor == "pytorch" and "transformer" not in outputs:
        issues.append(_at("missing_field", "/outputs/transformer", "pytorch needs a transformer output."))
    if len(set(outputs.values())) != len(outputs):
        issues.append(_at("duplicate_output", "/outputs", "Each output role needs its own file."))
    inputs = doc["inputs"]
    for key, path in (("role", "role"), ("file_name", "file_name"), ("config_key", "config_key")):
        if len({item[key] for item in inputs}) != len(inputs):
            issues.append(_at("duplicate_input", f"/inputs/{path}", f"Each input needs its own {key}."))
    workspace = doc["workspace"]
    if not workspace["entrypoint"].endswith(".py"):
        issues.append(_at("invalid_format", "/workspace/entrypoint", "The entrypoint is a Python file."))
    if len({workspace[k] for k in ("entrypoint", "config_file", "requirements_file", "feature_schema_file")}) != 4:
        issues.append(_at("duplicate_input", "/workspace", "Workspace files must be four different names."))
    resources = doc["resources"]
    accel_type = resources.get("accelerator_type", "none")
    accel_model = resources.get("accelerator_model", "")
    if accel_type == "none" and accel_model:
        issues.append(_at("conflicting_field", "/resources/accelerator_model", "CPU recipes cannot select a GPU model."))
    if accel_type == "gpu" and flavor != "pytorch":
        issues.append(_at("invalid_value", "/resources/accelerator_type", "GPU acceleration is only supported for pytorch recipes."))
    if calibration["score_source"] not in SERVING_SCORE_SOURCES:
        return issues, [_at(
            "serving_score_source_unsupported", "/calibration/score_source",
            "Serving cannot score this source yet. Retrain and quality stay blocked until it can.",
        )]
    return issues, []


def _scenario(doc, now):
    issues = []
    scoring, label = doc["scoring"], doc["label_clock"]
    if scoring["source"] == "recorded_probability" and "probability_column" not in scoring:
        issues.append(_at("missing_field", "/scoring/probability_column", "Recorded scoring needs a probability column."))
    if scoring["source"] == "live_version" and "probability_column" in scoring:
        issues.append(_at("conflicting_field", "/scoring/probability_column", "Live scoring does not read a column."))
    if label["mode"] == "fixed_delay" and label["delay_windows_min"] > label["delay_windows_max"]:
        issues.append(_at("empty_range", "/label_clock/delay_windows_min", "The delay range is empty."))
    if now is not None:
        clock, limits = doc["event_clock"], doc["limits"]
        start = datetime.fromisoformat(clock["start_at"].replace("Z", "+00:00"))
        if start + timedelta(seconds=clock["seconds_per_sample"] * limits["max_rows"]) > now:
            issues.append(_at("event_time_in_future", "/event_clock/start_at", "Event time must end before now."))
    return issues


def _report(doc):
    issues = []
    if [w["ordinal"] for w in doc["windows"]] != list(range(1, len(doc["windows"]) + 1)):
        issues.append(_at("window_order", "/windows", "Window ordinals must run 1..n without gaps."))
    for name, pool in doc["ledger"].items():
        if pool["used"] > pool["quota"]:
            issues.append(_at("ledger_overdrawn", f"/ledger/{name}/used", "Used labels exceed the quota."))
    cost = doc["cost"]
    if doc["execution_mode"] == "record_only":
        for name in ("training_jobs", "vcpu_seconds"):
            if cost[name]:
                issues.append(_at("record_only_violation", f"/cost/{name}", "A record-only run creates no jobs."))
    recovery = doc["recovery"]
    if (recovery["status"] == "measured") != (recovery["windows_to_recover"] is not None):
        issues.append(_at("recovery_inconsistent", "/recovery/windows_to_recover", "Only a measured recovery has a count."))
    return issues


def _semantic(kind, doc, now):
    if kind == "dataset":
        return _dataset(doc), []
    if kind == "ct.policy":
        return _policy(doc), []
    if kind == "training.recipe":
        return _recipe(doc)
    if kind == "replay.scenario":
        return _scenario(doc, now), []
    return _report(doc), []


# --- Public entry points ---------------------------------------------------------------------------------------


def _merge(schema, scan):
    flagged = {path for path, _ in scan}
    keep = [i for i in schema if i.path not in flagged]
    return [Issue(code, path, f"Remove the {code.removeprefix('forbidden_')} from this value.") for path, code in scan] + keep


def validate(document, *, kind=None, now=None):
    """Validate one document. now is the wall clock, needed only to check a scenario's event time is in the past."""
    if not isinstance(document, dict):
        return Result([Issue("invalid_type", "", "The document must be an object.")])
    found = document.get("kind")
    if found not in KINDS or kind not in (None, found):
        return Result([Issue("unknown_kind", "/kind", "Unknown or mismatched document kind.")])
    if document.get("schema_version") != SCHEMA_VERSION:
        return Result([Issue("unsupported_version", "/schema_version", f"Only schema_version {SCHEMA_VERSION}.")])
    errors = _merge(_schema_issues(f"{FILES[found]}.schema.json", document), forbidden(document))
    warnings = []
    if not errors:
        errors, warnings = _semantic(found, document, now)
    return Result(sorted(errors, key=lambda i: (i.path, i.code)), warnings)


def editable(state):
    return state not in IMMUTABLE_STATES


def unbound(document):
    """Binding slots still null. An export has them all null. Publish needs none."""
    if document.get("kind") == "training.recipe":
        return ["snapshot_id"] if document["workspace"]["snapshot_id"] is None else []
    return sorted(name for name, value in document.get("bindings", {}).items() if value is None)


@lru_cache(maxsize=1)
def dto_names():
    schema = json.loads((SCHEMA_DIR / "api.schema.json").read_text(encoding="utf-8"))
    return tuple(schema["$defs"])


def validate_dto(name, payload, *, now=None):
    if name not in dto_names():
        raise ContractError("Unknown DTO.")
    errors = _schema_issues(f"api.schema.json#/$defs/{name}", payload)
    if name.endswith("Request"):
        errors = _merge(errors, forbidden(payload))
    if not errors and name == "ConfigRevision" and payload["immutable"] == editable(payload["state"]):
        errors = [Issue("immutable_mismatch", "/immutable", "immutable must equal state in (published, superseded).")]
    if not errors and name == "ReplaySessionView" and (payload["run_number"] > 1) != bool(payload["rerun_of_session_id"]):
        errors = [Issue("rerun_inconsistent", "/rerun_of_session_id", "Only a re-run has run_number above 1 and a source session.")]
    if not errors and isinstance(payload, dict) and isinstance(payload.get("document"), dict):
        nested = validate(payload["document"], now=now)
        errors = [Issue(i.code, "/document" + i.path, i.message) for i in nested.errors]
    return Result(sorted(errors, key=lambda i: (i.path, i.code)))

import json
from io import BytesIO
from pathlib import Path

import pytest

from apps.catalog.datasets.validation import validate_csv
from common.contracts.validator import SCHEMA_DIR, validate

EXAMPLES = SCHEMA_DIR.parents[1] / "examples/v1/valid"


def example(name):
    return json.loads((EXAMPLES / f"dataset.{name}.json").read_text(encoding="utf-8"))


def schema(doc):
    features = doc["columns"]["features"]
    return {
        "type": "object", "x-feature-order": features["order"], "required": features["order"],
        "properties": {k: {"type": "number" if k in features["numeric"] else "string"} for k in features["order"]},
    }


def mapping():
    doc = example("diabetes-logreg")
    doc["columns"].update(
        sample_id={"mode": "column", "name": "id"}, group_id={"mode": "none"},
        features={"order": ["x"], "numeric": ["x"], "categorical": []},
        label={"name": "y", "positive": "yes", "negative": "no"},
        event_time={"mode": "ordinal_column", "name": "t"},
        label_time={"mode": "ordinal_column", "name": "arrival"},
    )
    doc["splits"] = [{"purpose": "replay", "rule": {"type": "all"}}]
    return doc


CSV = b"id,x,t,arrival,y\na,1,0,1,yes\nb,2,1,2,no\n"


@pytest.mark.parametrize(("before", "after", "code"), [
    (b"b,2", b"a,2", "duplicate_id"), (b"b,2", b",2", "missing_id"),
    (b",no", b",", "missing_label"), (b",no", b",other", "unknown_class"),
    (b",no", b",yes", "missing_class"), (b",2,1", b",nan,1", "wrong_type"),
    (b"1,2,no", b"1,0,no", "invalid_time"), (b"1,2,no", b"t,2,no", "invalid_time"),
    (b"id,x", b"id,z", "missing_column"), (b"id,x", b"id,id", "invalid_header"),
    (b",no", b",no,extra", "invalid_row"), (b",no", b",\xff", "invalid_csv"),
])
def test_bad_rows_have_fix_hints(before, after, code):
    doc = mapping()
    result = validate_csv(BytesIO(CSV.replace(before, after)), doc, schema(doc))
    assert any(e["code"] == code and e["message"] and e["row"] >= 1 for e in result.errors)
    assert all(s["hint"] for s in result.summary)


def test_separate_labels_join_by_id_and_never_enter_predict():
    doc = mapping()
    features = b"id,x,t\na,1,0\nb,2,1\n"
    labels = b"id,arrival,y\nb,2,no\na,1,yes\n"
    rows = []
    joined = validate_csv(BytesIO(features), doc, schema(doc), BytesIO(labels), on_row=rows.append)
    assert not joined.errors and joined.positive_rows == 1
    assert [r["features"] for r in rows] == [{"x": 1}, {"x": 2}]
    assert joined.sets == validate_csv(BytesIO(CSV), doc, schema(doc)).sets
    bad = validate_csv(BytesIO(features), doc, schema(doc), BytesIO(labels.replace(b"b,", b"a,")))
    assert {"duplicate_id", "missing_label"} <= {e["code"] for e in bad.errors}
    extra = validate_csv(BytesIO(features), doc, schema(doc), BytesIO(labels + b"c,3,no\n"))
    assert extra.errors[0]["code"] == "orphan_label"


def test_splits_overlap_limits_and_schema():
    doc = mapping()
    doc["splits"].append({"purpose": "reference", "rule": {"type": "row_range", "start": 0, "end": 1}})
    result = validate_csv(BytesIO(CSV), doc, schema(doc))
    assert result.errors[0]["code"] == "overlapping_sets"
    assert validate_csv(BytesIO(CSV), doc, {}).errors[0]["code"] == "schema_mismatch"
    doc["splits"][1]["rule"] = {"type": "row_range", "start": 2, "end": 3}
    assert validate_csv(BytesIO(CSV), doc, schema(doc)).errors[0]["code"] == "empty_set"
    doc["limits"]["max_rows"] = 1
    assert "row_limit" in {e["code"] for e in validate_csv(BytesIO(CSV), doc, schema(doc)).errors}


def test_multiline_record_size_and_calibration_classes():
    doc = mapping()
    large = b'id,x,t,arrival,y\na,"' + b'1,2\n' * 270000
    assert validate_csv(BytesIO(large), doc, schema(doc)).errors[0]["code"] == "invalid_csv"
    doc["splits"] = [
        {"purpose": "calibration", "rule": {"type": "row_range", "start": 0, "end": 1}},
        {"purpose": "replay", "rule": {"type": "row_range", "start": 1, "end": 2}},
    ]
    result = validate_csv(BytesIO(CSV), doc, schema(doc))
    assert result.errors[0]["code"] == "missing_class"


@pytest.mark.parametrize("name", ["baf-mlp", "diabetes-logreg"])
def test_contract_examples_with_synthetic_rows(name):
    doc = example(name)
    assert validate(doc).valid
    c = doc["columns"]
    order = c["features"]["order"]
    header = [*order, "month", "encounter_id", "patient_nbr", c["label"]["name"]]
    rows = [",".join(header)]
    for i in range(800):
        label = c["label"]["positive" if i % 2 else "negative"]
        rows.append(",".join(["1"] * len(order) + [str(i // 100), str(i), str(i // 2), label]))
    result = validate_csv(BytesIO("\n".join(rows).encode()), doc, schema(doc))
    assert not result.errors
    assert len(result.sets) == 6
    assert sum(s["rows"] for s in result.sets.values()) == 800


def test_full_bank_csv():
    doc = example("bank-marketing-hgb")
    path = Path("data/third-model/bank-marketing/bank-additional-full.csv")
    if not path.exists():
        pytest.skip("Run fetch_bank_marketing.py from services/control-plane")
    artifact = Path(__file__).resolve().parents[6] / "models/bank-marketing-hgb/artifacts/input_schema.json"
    with path.open("rb") as stream:
        result = validate_csv(stream, doc, json.loads(artifact.read_text(encoding="utf-8")))
    assert not result.errors
    assert (result.rows, result.positive_rows) == (41188, 4640)
    assert sum(s["rows"] for s in result.sets.values()) == 41188

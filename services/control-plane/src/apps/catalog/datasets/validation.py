"""Stream raw CSV rows. Keep joins and uniqueness indexes in a private temporary database."""

import csv
import hashlib
import math
import sqlite3
from contextlib import closing
from datetime import UTC, datetime, timedelta
from io import TextIOWrapper

from ct_statistics import canonical_json, stable_hash

MAX_RECORD_CHARS = 1024 * 1024


class Result:
    def __init__(self):
        self.errors = []
        self.counts = {}
        self.rows = self.positive_rows = 0
        self.sets = {}

    def error(self, code, hint, row=1, column=None):
        item = self.counts.setdefault(code, {"code": code, "count": 0, "hint": hint})
        item["count"] += 1
        # Keep exact counts but bound diagnostic storage for a completely malformed file.
        if len(self.errors) < 1000:
            self.errors.append({"code": code, "message": hint, "row": row, "column": column})
        return self

    @property
    def summary(self):
        return list(self.counts.values())[:20]


def _records(stream, doc, required, result):
    number = 1
    try:
        with TextIOWrapper(stream, encoding="utf-8-sig", newline="") as text:
            size = 0

            def lines():
                nonlocal size
                while line := text.readline(MAX_RECORD_CHARS + 1):
                    size += len(line)
                    if size > MAX_RECORD_CHARS:
                        raise csv.Error
                    yield line

            reader = csv.reader(lines(), delimiter=doc["format"]["delimiter"], strict=True)
            header = next(reader, [])
            size = 0
            if not header or "" in header or len(set(header)) != len(header):
                result.error("invalid_header", "Use a header with unique, non-empty names.")
                return
            if missing := required - set(header):
                for column in sorted(missing):
                    result.error("missing_column", "Add the mapped column or correct its name.", column=column)
                return
            for number, values in enumerate(reader, 2):
                size = 0
                if number > doc["limits"]["max_rows"] + 1:
                    result.error("row_limit", "Reduce the number of rows or raise max_rows.", number - 1)
                    return
                if len(values) != len(header):
                    result.error("invalid_row", "Match the header field count and quote delimiters.", number)
                    continue
                yield number, dict(zip(header, values, strict=True))
    except (csv.Error, UnicodeError):
        result.error("invalid_csv", "Check UTF-8, field sizes and CSV quoting.", number)


def _types(schema, features):
    order = features["order"]
    props = schema.get("properties")
    if not isinstance(props, dict) or schema.get("type") != "object":
        return None
    if schema.get("x-feature-order", list(props)) != order or set(props) != set(order):
        return None
    types = {}
    for key in order:
        prop = props[key]
        kind = prop.get("type") if isinstance(prop, dict) else None
        kinds = kind if isinstance(kind, list) else [kind]
        allowed = ("number", "integer") if key in features["numeric"] else ("string",)
        if not any(k in allowed for k in kinds) or any(k not in (*allowed, "null") for k in kinds):
            return None
        types[key] = kinds
    return types


def _value(value, kinds):
    if not value.strip():
        if "null" in kinds:
            return None
        raise ValueError
    if "string" in kinds:
        return value
    if "integer" in kinds:
        return int(value)
    number = float(value)
    if not math.isfinite(number):
        raise ValueError
    return number


def _clock(spec, row, index):
    if spec["mode"] == "row_order":
        return index
    if spec["mode"] == "none":
        return None
    value = row[spec["name"]]
    if spec["mode"] == "ordinal_column":
        if not value.isdecimal():
            raise ValueError
        return int(value)
    instant = datetime.fromisoformat(value)
    if instant.tzinfo is None:
        raise ValueError
    return instant


def _label_time(arrival):
    if arrival is None:
        return None
    if isinstance(arrival, int):
        arrival = datetime(1970, 1, 1, tzinfo=UTC) + timedelta(seconds=arrival)
    return arrival.astimezone(UTC).isoformat().replace("+00:00", "Z")


def _matches(rule, index, event, sample_id, group_id):
    match rule["type"]:
        case "row_range":
            if not rule["start"] <= index < rule["end"]:
                return False
        case "ordinal_range":
            if not rule["from"] <= event <= rule["to"]:
                return False
        case "time_range":
            if not datetime.fromisoformat(rule["from_at"]) <= event < datetime.fromisoformat(rule["to_at"]):
                return False
    if split := rule.get("hash_split"):
        key = group_id if split["key"] == "group_id" else sample_id
        if not key:
            raise ValueError
        bucket = stable_hash(split["seed"], "split", key) % 100
        return split["percent_from"] <= bucket < split["percent_to"]
    return True


def _index_labels(db, stream, doc, result, keys, id_key):
    db.execute("CREATE TABLE labels (id TEXT PRIMARY KEY, number INTEGER, value TEXT, arrival TEXT)")
    c = doc["columns"]
    for number, row in _records(stream, doc, keys | {id_key}, result):
        sample = row[id_key].strip()
        if not sample:
            result.error("missing_id", "Supply a sample ID.", number, id_key)
            continue
        values = (sample, number, row[c["label"]["name"]], row.get(c["label_time"].get("name")))
        if not db.execute("INSERT OR IGNORE INTO labels VALUES (?,?,?,?)", values).rowcount:
            result.error("duplicate_id", "Keep one label per ID.", number, id_key)


def validate_csv(stream, doc, schema, labels=None, *, on_row=None, on_label=None):
    result = Result()
    result.input_schema = schema
    for item, label in iter_csv(stream, doc, schema, labels, result=result):
        if on_row:
            on_row(item)
        if on_label and item["purpose"] == "replay":
            on_label((item["sample_id"], label, item["label_time"]))
    return result


def iter_csv(stream, doc, schema, labels=None, *, result):
    c = doc["columns"]
    types = _types(schema, c["features"])
    if not types:
        result.error("schema_mismatch", "Match feature order and types to the Version input schema.")
        return
    id_key = c["sample_id"]["name"] if c["sample_id"]["mode"] == "column" else None
    group_key = c["group_id"]["name"] if c["group_id"]["mode"] == "column" else None
    label = c["label"]
    label_key = label["name"]
    arrival_key = c["label_time"].get("name")
    event_key = c["event_time"].get("name")
    required = set(types) | ({id_key, group_key, event_key} - {None})
    label_keys = {label_key, arrival_key} - {None}
    hashes = {s["purpose"]: hashlib.sha256() for s in doc["splits"]}
    counts = dict.fromkeys(hashes, 0)
    positives = dict.fromkeys(hashes, 0)
    with closing(sqlite3.connect("")) as db:
        db.execute("CREATE TABLE samples (id TEXT PRIMARY KEY)")
        db.execute("CREATE TABLE groups_seen (id TEXT PRIMARY KEY, purpose TEXT)")
        if labels is not None:
            if not id_key:
                result.error("missing_id", "Map an ID column in both files.")
                return
            _index_labels(db, labels, doc, result, label_keys, id_key)
        else:
            required |= label_keys
        for number, row in _records(stream, doc, required, result):
            result.rows += 1
            index = number - 2
            sample = row[id_key].strip() if id_key else str(index)
            group = row[group_key].strip() if group_key else None
            if not sample or group == "":
                result.error("missing_id", "Supply a sample and mapped group ID.", number, id_key if not sample else group_key)
                continue
            if not db.execute("INSERT OR IGNORE INTO samples VALUES (?)", (sample,)).rowcount:
                result.error("duplicate_id", "Use a unique sample ID.", number, id_key)
                continue
            if labels is not None:
                pair = db.execute("SELECT value, arrival FROM labels WHERE id=?", (sample,)).fetchone()
                if not pair:
                    result.error("missing_label", "Add a label for this ID.", number, label_key)
                    continue
                row[label_key] = pair[0]
                if arrival_key:
                    row[arrival_key] = pair[1]
            value = row[label_key]
            if value not in (label["positive"], label["negative"]):
                result.error("unknown_class" if value.strip() else "missing_label",
                             "Provide a mapped positive or negative class.", number, label_key)
                continue
            positive = value == label["positive"]
            result.positive_rows += positive
            features = {}
            for key, kinds in types.items():
                try:
                    features[key] = _value(row[key], kinds)
                except ValueError:
                    result.error("wrong_type", "Use the Version input type and finite numeric values.", number, key)
            if len(features) != len(types):
                continue
            try:
                event = _clock(c["event_time"], row, index)
                arrival = _clock(c["label_time"], row, index)
                if arrival is not None and arrival < event:
                    raise ValueError
                normalized_arrival = _label_time(arrival)
                purposes = [s["purpose"] for s in doc["splits"] if _matches(s["rule"], index, event, sample, group)]
            except (TypeError, ValueError, OverflowError):
                result.error("invalid_time", "Use matching clocks, valid ranges and arrival at or after the event.", number, event_key)
                continue
            if not purposes:
                continue
            purpose = purposes[0]
            if group:
                db.execute("INSERT OR IGNORE INTO groups_seen VALUES (?,?)", (group, purpose))
                if db.execute("SELECT purpose FROM groups_seen WHERE id=?", (group,)).fetchone()[0] != purpose:
                    result.error("overlapping_sets", "Keep each group in a single set.", number, group_key)
                    continue
            if len(purposes) > 1:
                result.error("overlapping_sets", "Use disjoint split ranges or hash buckets.", number)
                continue
            item = {"sample_id": sample, "features": features, "purpose": purpose,
                    "event_time": str(event), "label_time": normalized_arrival}
            hashes[purpose].update(canonical_json([item, group, positive]) + b"\n")
            counts[purpose] += 1
            positives[purpose] += positive
            yield item, int(positive)
        if labels is not None:
            for (number,) in db.execute("SELECT number FROM labels WHERE id NOT IN (SELECT id FROM samples)"):
                result.error("orphan_label", "Remove labels without a matching sample.", number, id_key)
    if not result.errors:
        if not 0 < result.positive_rows < result.rows:
            result.error("missing_class", "Include both mapped classes in the dataset.")
        if not all(counts.values()):
            result.error("empty_set", "Adjust the split rules so every requested set contains rows.")
        if counts.get("calibration") and not 0 < positives["calibration"] < counts["calibration"]:
            result.error("missing_class", "Include both mapped classes in the calibration set.")
    result.sets = {
        p: {"rows": counts[p], "positive_rows": positives[p], "sha256": h.hexdigest()} for p, h in hashes.items()
    }

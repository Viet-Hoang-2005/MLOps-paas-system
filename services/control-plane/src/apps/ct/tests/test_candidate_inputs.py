import csv
import io
import json
from types import SimpleNamespace

from apps.ct import datasets
from apps.ctconfig import snapshots


def test_candidate_inputs_write_label_indexes_for_named_classes(monkeypatch):
    # The dataset layer already yields 0 for the negative class and 1 for the positive class.
    snapshot = SimpleNamespace(
        features=["age"], label_classes=["no", "yes"], split_counts={"initial_train": 2},
    )
    recipe = {
        "workspace": {"config_file": "config.json", "feature_schema_file": "schema.json", "requirements_file": "requirements.txt"},
        "hyperparameters": {},
        "inputs": [{"role": "retrain", "file_name": "retrain.csv", "config_key": "train_file"}],
    }
    files = {"config.json": b"{}", "schema.json": json.dumps({"feature_order": ["age"]}).encode(), "requirements.txt": b""}
    rows = [({"features": {"age": 30}, "purpose": "initial_train"}, 0), ({"features": {"age": 50}, "purpose": "initial_train"}, 1)]
    monkeypatch.setattr(datasets, "candidate_snapshot", lambda run: snapshot)
    monkeypatch.setattr(datasets, "read", lambda storage, ref, limit=None: files[ref])
    monkeypatch.setattr(snapshots, "iter_purposes", lambda snap, purposes: iter(rows))
    run = SimpleNamespace(recipe={"document": recipe, "files": {name: name for name in files}})

    sources, _, count = datasets.candidate_inputs(run, None, [])

    assert list(csv.reader(io.StringIO(sources["retrain.csv"].decode()))) == [["age", "y"], ["30", "0"], ["50", "1"]]
    assert count == 2


def test_gate_holdout_csv_uses_class_names_like_the_gate_scorer(monkeypatch):
    # The Gate runner maps the Label column through the policy's class names.
    snapshot = SimpleNamespace(features=["age"])
    rows = [("a", {"age": 30}, 0), ("b", {"age": 50}, 1)]
    monkeypatch.setattr(snapshots, "iter_rows", lambda snap, purpose: iter(rows))

    value = datasets.snapshot_csv(snapshot, "historical_holdout", ["age", "Label"], {"0": "no", "1": "yes"})

    assert list(csv.reader(io.StringIO(value.decode()))) == [["age", "Label"], ["30", "no"], ["50", "yes"]]

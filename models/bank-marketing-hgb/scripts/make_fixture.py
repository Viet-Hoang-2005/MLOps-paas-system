"""Rebuild fixtures/ from the verified CSV and artifacts/ (dev tool, run in the model-packager image: scikit-learn 1.7.2).

    docker run --rm --entrypoint python -v "$PWD:/repo" -w /repo mlops-paas-model-packager \
        models/bank-marketing-hgb/scripts/make_fixture.py

Writes a raw semicolon CSV sample (header + every 400th row + the scored rows, in file order, bytes untouched)
and expected scores for rows picked by calibrated probability. `row_id` is the 0-based data row in the full CSV.
"""

import json
from pathlib import Path

import joblib
import pandas as pd
from scipy.special import expit

BASE = Path(__file__).resolve().parents[1]
RAW = BASE.parents[1] / "data" / "third-model" / "bank-marketing" / "bank-additional-full.csv"
QUANTILES = (0.0, 0.01, 0.25, 0.5, 0.75, 0.99, 1.0)


def main():
    model = joblib.load(BASE / "artifacts" / "model.joblib")
    calibration = json.loads((BASE / "artifacts" / "calibration.json").read_text())
    mapping = json.loads((BASE / "artifacts" / "label_mapping.json").read_text())
    features = list(model.feature_names_in_)
    frame = pd.read_csv(RAW, sep=";", keep_default_na=False)
    score = model.decision_function(frame[features])
    probability = expit(calibration["slope"] * score + calibration["intercept"])
    order = probability.argsort()
    picks = sorted({int(order[round(q * (len(order) - 1))]) for q in QUANTILES})
    rows = []
    for index in picks:
        record = frame.iloc[index]
        positive = probability[index] >= calibration["decision_threshold"]
        rows.append({
            "row_id": index,
            "features": {name: record[name].item() if hasattr(record[name], "item") else record[name] for name in features},
            "decision_score": float(score[index]),
            "positive_class_probability": float(probability[index]),
            "label": mapping["1" if positive else "0"],
        })
    keep = sorted(set(range(0, len(frame), 400)) | set(picks))
    lines = RAW.read_bytes().splitlines(keepends=True)
    (BASE / "fixtures").mkdir(exist_ok=True)
    (BASE / "fixtures" / "bank-additional-sample.csv").write_bytes(lines[0] + b"".join(lines[1 + i] for i in keep))
    expected = {
        "calibration_version": calibration["calibration_version"],
        "decision_threshold": calibration["decision_threshold"],
        "class_mapping": mapping,
        "rows": rows,
    }
    (BASE / "fixtures" / "expected_scores.json").write_text(json.dumps(expected, indent=2) + "\n", encoding="utf-8")
    print(json.dumps([(r["row_id"], round(r["positive_class_probability"], 5), r["label"]) for r in rows]))


if __name__ == "__main__":
    main()

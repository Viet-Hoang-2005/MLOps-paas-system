"""Quality metrics for the restricted Evaluator and data custodian."""

from sklearn.metrics import (
    average_precision_score,
    balanced_accuracy_score,
    confusion_matrix,
)


def subgroup_scores(frame, labels, predicted):
    """Report each marginal group once, with undefined rates left unmeasured."""
    from fairlearn.metrics import MetricFrame

    from replay.rq1.report import rate

    rows = []
    for attribute in ("age", "gender", "medical_specialty"):
        groups = (
            frame[attribute].fillna("Missing").str.strip().replace(["", "?"], "Missing")
        )
        scores = MetricFrame(
            metrics=lambda y, p: confusion_matrix(y, p, labels=[0, 1]),
            y_true=labels,
            y_pred=predicted,
            sensitive_features=groups,
        )
        for group, matrix in scores.by_group.items():
            tn, fp, fn, tp = matrix.ravel().tolist()
            positives, negatives = tp + fn, tn + fp
            n = positives + negatives
            values = {
                "balanced_accuracy": (tp / positives + tn / negatives) / 2
                if positives and negatives
                else None,
                "recall": rate(tp, positives),
                "false_negative_rate": rate(fn, positives),
                "false_positive_rate": rate(fp, negatives),
                "selection_rate": rate(tp + fp, n),
            }
            for metric, value in values.items():
                rows.append(
                    {
                        "attribute": attribute,
                        "group": group,
                        "n": n,
                        "metric": metric,
                        "champion": value,
                        "candidate": None,
                        "status": "insufficient_data"
                        if value is None
                        else "missing_group"
                        if group == "Missing"
                        else "ok",
                        "small_n_threshold": None,
                        "threshold_source": None,
                    }
                )
    return rows


def quality(labels, scores, threshold, metric):
    if not len(labels):
        return {
            "rows": 0,
            "positives": 0,
            "error": None,
            "primary": None,
            "brier": None,
        }
    positives = int(labels.sum())
    predicted = scores >= threshold
    primary = None
    if 0 < positives < len(labels):
        if metric == "average_precision":
            primary = float(average_precision_score(labels, scores))
        elif metric == "balanced_accuracy":
            primary = float(balanced_accuracy_score(labels, predicted))
        else:
            raise ValueError(f"Unknown metric: {metric}")
    return {
        "rows": len(labels),
        "positives": positives,
        "error": float((labels != predicted).mean()),
        "primary": primary,
        "brier": float(((labels - scores) ** 2).mean()),
    }

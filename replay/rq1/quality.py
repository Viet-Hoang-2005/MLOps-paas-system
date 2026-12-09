"""Quality metrics for the restricted Evaluator and data custodian."""

from sklearn.metrics import average_precision_score, balanced_accuracy_score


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

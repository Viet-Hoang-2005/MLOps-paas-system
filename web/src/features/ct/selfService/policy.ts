import type { PolicyDocument } from "./types";

export const choices = {
  mode: ["live", "replay"],
  "gate.metric": [
    "balanced_accuracy",
    "average_precision",
    "roc_auc",
    "f1",
    "error_rate",
  ],
  "cutover.mode": ["stop_at_candidate", "manual_approval", "automatic"],
  "label_budget.quota.mode": ["auto", "manual"],
} as const;
export const groups = {
  general: ["title", "description", "mode", "seed"],
  bindings: [
    "bindings.champion_version_id",
    "bindings.dataset_id",
    "bindings.recipe_id",
  ],
  window: [
    "window.size_rows",
    "window.duration_seconds",
    "window.grace_seconds",
  ],
  audit: [
    "audit.every_n_windows",
    "audit.first_round_rows",
    "audit.second_round_rows",
  ],
  thresholds: [
    "thresholds.delta_keep",
    "thresholds.delta_harm",
    "thresholds.tau_disagree",
    "thresholds.min_positive_labels",
  ],
  labels: [
    "label_budget.pool_percent.verify",
    "label_budget.pool_percent.train",
    "label_budget.pool_percent.gate",
    "label_budget.collection_percent",
    "label_budget.quota.mode",
    "label_budget.quota.verify",
    "label_budget.quota.train",
    "label_budget.quota.gate",
  ],
  compute: [
    "compute_budget.max_training_jobs",
    "compute_budget.max_vcpu_seconds",
    "run_limits.deadline_at",
    "run_limits.max_wall_seconds",
  ],
  retrain: ["retrain.min_rows", "retrain.min_positives"],
  gate: [
    "gate.metric",
    "gate.min_rows",
    "gate.min_positives",
    "gate.minimum_primary_improvement",
    "gate.historical_max_primary_loss",
    "gate.historical_max_recall_loss",
    "gate.historical_max_brier_increase",
  ],
  cutover: ["cutover.mode"],
};

export function parsePolicy(text: string) {
  try {
    if (new TextEncoder().encode(text).length > 256 * 1024) return null;
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value))
      return null;
    // JSON.parse drops duplicate keys. Count member separators outside strings before and after parsing.
    let members = 0;
    function valid(item: unknown, depth: number): boolean {
      if (depth > 12) return false;
      if (typeof item === "number") return Number.isFinite(item);
      if (!item || typeof item !== "object") return true;
      if (!Array.isArray(item)) members += Object.keys(item).length;
      return Object.values(item).every((child) => valid(child, depth + 1));
    }
    if (!valid(value, 1)) return null;
    const separators =
      text.replace(/"(?:\\.|[^"\\])*"/g, "").split(":").length - 1;
    return members === separators ? (value as PolicyDocument) : null;
  } catch {
    return null;
  }
}

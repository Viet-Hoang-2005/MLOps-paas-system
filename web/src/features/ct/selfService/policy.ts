import { z } from "zod";
import { get } from "react-hook-form";
import { published, schema, type Workspace } from "./fixtures";
import type {
  ConfigDiffResponse,
  ConfigRevision,
  ConfigValidateResponse,
  Issue,
  PolicyDocument,
} from "./types";

const count = z.int().min(0).max(2147483647);
const pools = z.strictObject({ verify: count, train: count, gate: count });
const binding = z.string().nullable();
const minimums = {
  min_rows: z.int().min(1).max(1000000),
  min_positives: z.int().min(1).max(1000000),
};
const ratio = z.number().min(0).max(1);
const choices = {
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
const policy = z.strictObject({
  kind: z.literal("ct.policy"),
  schema_version: z.literal(1),
  template: z.literal("b4"),
  title: z.string().min(1).max(80),
  description: z.string().max(500).optional(),
  mode: z.enum(choices.mode),
  seed: z.int().nonnegative(),
  bindings: z.strictObject({
    champion_version_id: binding,
    dataset_id: binding,
    recipe_id: binding,
  }),
  window: z.strictObject({
    size_rows: z.int().min(16).max(20000),
    duration_seconds: z.int().min(60).max(86400).optional(),
    grace_seconds: z.int().min(0).max(3600).optional(),
  }),
  audit: z.strictObject({
    every_n_windows: z.int().min(1).max(64),
    first_round_rows: z.int().min(1).max(20000),
    second_round_rows: z.int().min(0).max(20000),
  }),
  thresholds: z.strictObject({
    delta_keep: ratio.positive(),
    delta_harm: ratio.positive(),
    tau_disagree: ratio.positive(),
    min_positive_labels: z.int().min(0).max(100000),
  }),
  retrain: z.strictObject(minimums),
  gate: z.strictObject({
    ...minimums,
    metric: z.enum(choices["gate.metric"]),
    minimum_primary_improvement: ratio,
    historical_max_primary_loss: ratio,
    historical_max_recall_loss: ratio,
    historical_max_brier_increase: ratio,
  }),
  label_budget: z.strictObject({
    pool_percent: pools,
    collection_percent: z.int().min(100).max(300),
    quota: pools
      .partial()
      .extend({ mode: z.enum(choices["label_budget.quota.mode"]) }),
  }),
  run_limits: z.strictObject({
    deadline_at: z.iso.datetime().nullable(),
    max_wall_seconds: z.int().min(60).max(604800),
  }),
  compute_budget: z.strictObject({
    max_training_jobs: z.int().min(0).max(100),
    max_vcpu_seconds: z.int().min(0).max(100000000),
  }),
  cutover: z.strictObject({ mode: z.enum(choices["cutover.mode"]) }),
});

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

export function optionsFor(path: string, { snapshots }: Workspace) {
  switch (path) {
    case "bindings.champion_version_id":
      return [{ value: schema.version_id, label: schema.version_label }];
    case "bindings.recipe_id":
      return [
        {
          value: published.document.bindings.recipe_id!,
          label: "HistGradientBoostingClassifier",
        },
      ];
    case "bindings.dataset_id":
      return snapshots
        .filter((s) => s.state === "ready")
        .map((s) => ({
          value: s.id,
          label: s.title + " · " + s.id.slice(0, 8),
        }));
    default:
      return choices[path as keyof typeof choices]?.map((value) => ({
        value,
        label: value,
      }));
  }
}
export function portable(document: PolicyDocument) {
  return {
    ...document,
    bindings: { champion_version_id: null, dataset_id: null, recipe_id: null },
  };
}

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

// Fixture response for POST validate. Both editors consume the same JSON pointers.
export function validate(
  value: unknown,
  workspace: Workspace,
): ConfigValidateResponse {
  const errors: Issue[] = [];
  const unbound: string[] = [];
  const result = policy.safeParse(value);
  function issue(path: string, message: string, code = "invalid_value") {
    errors.push({ path, message, code });
  }
  if (!result.success) {
    for (const error of result.error.issues)
      issue(error.path.length ? "/" + error.path.join("/") : "", error.message);
  } else {
    const doc = result.data;
    for (const path of groups.bindings) {
      if (
        !optionsFor(path, workspace)?.some((o) => o.value === get(doc, path))
      ) {
        unbound.push(path.split(".")[1]);
        issue(
          "/" + path.replaceAll(".", "/"),
          "Choose a resource in this project.",
          "unbound",
        );
      }
    }
    const { pool_percent, quota } = doc.label_budget;
    if (pool_percent.verify + pool_percent.train + pool_percent.gate !== 100)
      issue(
        "/label_budget/pool_percent",
        "Pool percentages must add up to 100.",
        "percent_sum",
      );
    if (quota.mode === "manual") {
      for (const key of ["verify", "gate", "train"] as const)
        if (quota[key] === undefined)
          issue("/label_budget/quota/" + key, "Enter a manual quota.");
      const total =
        (quota.verify ?? 0) + (quota.train ?? 0) + (quota.gate ?? 0);
      if (!total || total > 2147483647)
        issue(
          "/label_budget/quota",
          "Set a positive total quota up to 2147483647.",
        );
    }
    if (doc.mode === "live" && !doc.window.duration_seconds)
      issue("/window/duration_seconds", "Live mode needs a window duration.");
    for (const key of ["gate", "retrain"] as const)
      if (doc[key].min_positives > doc[key].min_rows)
        issue("/" + key + "/min_positives", "Positives cannot exceed rows.");
    if (doc.thresholds.delta_keep > doc.thresholds.delta_harm)
      issue("/thresholds/delta_keep", "delta_keep must not exceed delta_harm.");
  }
  return {
    valid: !errors.length,
    errors,
    warnings: [],
    blocked: [],
    unbound,
    checksum: errors.length ? null : published.checksum,
  };
}

export function diff(
  from: ConfigRevision,
  to: ConfigRevision,
): ConfigDiffResponse {
  const changes: ConfigDiffResponse["changes"] = [];
  for (const field of Object.values(groups).flat()) {
    const before = get(from.document, field),
      after = get(to.document, field);
    if (before !== after)
      changes.push({
        path: "/" + field.replaceAll(".", "/"),
        op:
          before === undefined
            ? "add"
            : after === undefined
              ? "remove"
              : "replace",
        before: before ?? null,
        after: after ?? null,
      });
  }
  return { changes, from_revision: from.revision, to_revision: to.revision };
}

export function saveRevision(
  workspace: Workspace,
  revision: ConfigRevision,
  expected_version: number,
): Workspace {
  const current = workspace.revisions.find((r) => r.id === revision.id);
  if (current?.immutable || (current?.version ?? 0) !== expected_version)
    return workspace;
  const revisions = [
    revision,
    ...workspace.revisions
      .filter((r) => r.id !== revision.id)
      .map((r) =>
        revision.state === "published" && r.state === "published"
          ? { ...r, state: "superseded" as const }
          : r,
      ),
  ];
  const snapshots = workspace.snapshots.map((s) => ({
    ...s,
    referenced_by: revisions.filter(
      (r) => r.document.bindings.dataset_id === s.id,
    ).length,
  }));
  return { revisions, snapshots };
}

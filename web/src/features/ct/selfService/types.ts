// DTOs for the self-service Datasets (P1) and Configuration (P2) pages.
// Shapes mirror services/control-plane/src/common/contracts/schemas/v1/api.schema.json.

export type Timestamp = string;

export interface Issue {
  code: string;
  path: string;
  message: string;
}

/* ---------------- Datasets ---------------- */

export type DatasetState =
  "uploading" | "validating" | "ready" | "failed" | "expired" | "deleting";

export interface DatasetView {
  id: string;
  project_id: string;
  version: number;
  state: DatasetState;
  title: string;
  file_name: string;
  size_bytes: number;
  sha256: string;
  rows: number | null;
  positive_rows: number | null;
  snapshot_digest: string | null;
  error_summary: { code: string; count: number; hint: string }[];
  upload: { method: "PUT"; url: string; expires_at: Timestamp } | null;
  expires_at: Timestamp | null;
  referenced_by: number;
  created_at: Timestamp;
}

export interface DatasetUploadCreateRequest {
  file_name: string;
  size_bytes: number;
  sha256: string;
}

export interface DatasetRowError {
  row: number;
  column: string | null;
  code: string;
  message: string;
}

export const splitPurposes = [
  "initial_train",
  "validation",
  "calibration",
  "reference",
  "historical_holdout",
  "replay",
] as const;
export type SplitPurpose = (typeof splitPurposes)[number];

export interface HashSplit {
  seed: number;
  key: "sample_id" | "group_id";
  percent_from: number;
  percent_to: number;
}

export interface SplitRule {
  type: "all" | "row_range" | "ordinal_range" | "time_range";
  start?: number;
  end?: number;
  from?: number;
  to?: number;
  from_at?: Timestamp;
  to_at?: Timestamp;
  hash_split?: HashSplit;
}

export type ColumnPick<M extends string> = { mode: M; name?: string };

export interface DatasetDocument {
  kind: "dataset";
  schema_version: 1;
  title: string;
  description?: string;
  source: { type: "upload"; upload_session_id: string };
  format: {
    delimiter: "," | ";" | "\t" | "|";
    encoding: "utf-8";
    header: true;
  };
  columns: {
    sample_id: ColumnPick<"row_number" | "column">;
    group_id: ColumnPick<"none" | "column">;
    label: { name: string; positive: string; negative: string };
    features: { order: string[]; numeric: string[]; categorical: string[] };
    ignore: string[];
    event_time: ColumnPick<"row_order" | "ordinal_column" | "timestamp_column">;
    label_time: ColumnPick<"none" | "ordinal_column" | "timestamp_column">;
  };
  splits: { purpose: SplitPurpose; rule: SplitRule }[];
  limits: { max_rows: number; max_bytes: number };
}

export interface DatasetMappingRequest {
  expected_version: number;
  document: DatasetDocument;
}

/** Fixture projection of the Version input schema. */
export interface VersionFeatureSchema {
  version_id: string;
  version_label: string;
  features: { name: string; kind: "numeric" | "categorical" }[];
  class_mapping: { "0": string; "1": string };
}

/* ---------------- Configuration ---------------- */

export type RevisionState = "draft" | "validated" | "published" | "superseded";
export type BaselineState =
  "not_started" | "computing" | "ready" | "stale" | "failed";

export interface PolicyDocument {
  kind: "ct.policy";
  schema_version: 1;
  title: string;
  description?: string;
  template: "b4";
  mode: "live" | "replay";
  seed: number;
  bindings: {
    champion_version_id: string | null;
    dataset_id: string | null;
    recipe_id: string | null;
  };
  window: {
    size_rows: number;
    duration_seconds?: number;
    grace_seconds?: number;
  };
  audit: {
    every_n_windows: number;
    first_round_rows: number;
    second_round_rows: number;
  };
  thresholds: {
    delta_keep: number;
    delta_harm: number;
    tau_disagree: number;
    min_positive_labels: number;
  };
  retrain: { min_rows: number; min_positives: number };
  gate: {
    metric:
      | "balanced_accuracy"
      | "average_precision"
      | "roc_auc"
      | "f1"
      | "error_rate";
    min_rows: number;
    min_positives: number;
    minimum_primary_improvement: number;
    historical_max_primary_loss: number;
    historical_max_recall_loss: number;
    historical_max_brier_increase: number;
  };
  label_budget: {
    pool_percent: { verify: number; train: number; gate: number };
    collection_percent: number;
    quota: {
      mode: "auto" | "manual";
      verify?: number;
      train?: number;
      gate?: number;
    };
  };
  run_limits: { deadline_at: Timestamp | null; max_wall_seconds: number };
  compute_budget: { max_training_jobs: number; max_vcpu_seconds: number };
  cutover: { mode: "stop_at_candidate" | "manual_approval" | "automatic" };
}

export interface ConfigRevision {
  id: string;
  project_id: string;
  revision: number;
  version: number;
  state: RevisionState;
  parent_revision_id: string | null;
  checksum: string | null;
  baseline: BaselineState;
  immutable: boolean;
  document: PolicyDocument;
  created_at: Timestamp;
  updated_at: Timestamp;
  published_at: Timestamp | null;
}

export interface BlockedFeature {
  feature: "replay" | "quality" | "decision" | "retrain" | "gate" | "cutover";
  missing: string[];
}

export interface ConfigValidateResponse {
  valid: boolean;
  errors: Issue[];
  warnings: Issue[];
  blocked: BlockedFeature[];
  unbound: string[];
  checksum: string | null;
}

export interface ConfigDiffChange {
  path: string;
  op: "add" | "remove" | "replace";
  before: unknown;
  after: unknown;
}

export interface ConfigDiffResponse {
  from_revision: number;
  to_revision: number;
  changes: ConfigDiffChange[];
}

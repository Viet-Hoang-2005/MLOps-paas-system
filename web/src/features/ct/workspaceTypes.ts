// DTOs for the self-service CT and Replay workspace.
// Shapes mirror services/control-plane/src/common/contracts/schemas/v1/api.schema.json.
import type {
  GateStatus,
  RunState,
  StepName,
  StepStatus,
} from "@/features/ct/types";

export type Timestamp = string;

export interface Issue {
  code: string;
  path: string;
  message: string;
}

/* ---------------- Datasets ---------------- */

export type DatasetState =
  | "uploading"
  | "validating"
  | "ready"
  | "failed"
  | "expired"
  | "deleting"
  | "imported";

export interface DatasetView {
  id: string;
  project_id: string;
  display_name?: string;
  is_default_name?: boolean;
  version: number;
  state: DatasetState;
  read_only?: boolean;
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
  download_url?: string | null;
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
  source:
    | { type: "upload"; upload_session_id: string }
    | { type: "artifact"; artifact_id: string };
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

export interface ReferenceArtifact {
  id: string;
  file_name: string;
  size_bytes: number;
  checksum: string;
  download_url?: string;
}

export interface SetupCheck {
  key:
    | "champion_serving"
    | "input_schema"
    | "label_mapping"
    | "calibration"
    | "threshold"
    | "reference_data";
  passed: boolean;
  detail: string;
  action: "deployments" | "versions" | "datasets" | null;
  optional?: boolean;
}

export interface SetupReadiness {
  version: { id: string; version: string; flavor: string } | null;
  is_champion: boolean;
  ready: boolean;
  checks: SetupCheck[];
}

export interface LiveCtStatus {
  public_endpoint?: boolean;
  active: boolean;
  revision_id: string | null;
  revision_display_name?: string | null;
  episode_key: string | null;
  cutover_mode: string | null;
  policy_version: number | null;
  baseline_stale: boolean;
  deactivated_reason: string | null;
  activated_at: Timestamp | null;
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
    metric: "balanced_accuracy" | "average_precision";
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
  display_name?: string;
  is_default_name?: boolean;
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

export interface RecipeDocument {
  kind: "training.recipe";
  schema_version: 1;
  title: string;
  description?: string;
  flavor: "sklearn" | "pytorch";
  algorithm: string;
  workspace: {
    snapshot_id: string | null;
    entrypoint: string;
    config_file: string;
    requirements_file: string;
    feature_schema_file: string;
  };
  inputs: {
    role: "retrain" | "validation" | "calibration" | "reference";
    file_name: string;
    config_key: string;
  }[];
  outputs: {
    model: string;
    input_schema: string;
    label_mapping: string;
    calibration: string;
    metrics: string;
    transformer?: string;
  };
  calibration: {
    method: "platt" | "temperature";
    score_source: "decision_function" | "raw_logit" | "predict_proba_logit";
  };
  hyperparameters: Record<string, string | number | boolean | null>;
  resources: {
    cpu_profile: "small" | "medium" | "large";
    max_runtime_seconds: number;
    accelerator_type?: "none" | "gpu";
    accelerator_model?: "" | "t4" | "a10g";
  };
}

export interface RecipeCpuProfileDetail {
  id: "small" | "medium" | "large";
  vcpu: number;
  memory_mb: number;
}

export interface RecipeLocalGpuDevice {
  id: string;
  name: string;
  memory_total_mib: number | null;
  memory_free_mib?: number | null;
}

export interface RecipeLocalGpu {
  status: string;
  reason?: string;
  devices: RecipeLocalGpuDevice[];
}

export interface RecipeCapabilities {
  backend?: "docker" | "argo" | string;
  supported_flavors: ("sklearn" | "pytorch")[];
  cpu_profiles: ("small" | "medium" | "large")[];
  cpu_profile_details?: RecipeCpuProfileDetail[];
  gpu_enabled: boolean;
  gpu_models: ("t4" | "a10g")[];
  local_gpu?: RecipeLocalGpu | null;
  runtime_options: number[];
}

export interface RecipeValidationResponse {
  valid: boolean;
  errors: Issue[];
  warnings: Issue[];
  required_vcpu_seconds: number | null;
}

export interface RecipeDryRunResponse {
  job_id: string;
  workspace_id: string;
  status: string;
}

export interface FrozenRecipe {
  id: string;
  display_name?: string;
  is_default_name?: boolean;
  document: RecipeDocument;
  checksum: string;
}

export interface RecipeCatalog {
  candidate_enabled: boolean;
  capabilities?: RecipeCapabilities | null;
  recipes: FrozenRecipe[];
}

export type CandidateAction = "approve" | "reject" | "rollback";
type GateLimit = Exclude<
  keyof PolicyDocument["gate"],
  "metric" | "min_rows" | "min_positives"
>;
interface HoldoutMetrics {
  primary: number;
  recall: number;
  brier: number;
}

export interface CandidateView {
  id: string;
  display_name?: string;
  is_default_name?: boolean;
  state: RunState;
  reason: string;
  candidate_version_id: string | null;
  training_job_id?: string | null;
  training_job_display_name?: string | null;
  build_id?: string | null;
  build_display_name?: string | null;
  deployment_id: string | null;
  deployment_display_name?: string | null;
  cutover_at: Timestamp | null;
  approval: { at: Timestamp } | null;
  steps: Partial<Record<StepName, StepStatus>>;
  gate: {
    status: GateStatus;
    reason: string;
    metric: PolicyDocument["gate"]["metric"];
    champion: number | null;
    candidate: number | null;
    delta: number | null;
    limits: Partial<Record<GateLimit, number>>;
    historical: { candidate?: HoldoutMetrics; champion?: HoldoutMetrics };
  } | null;
  can_approve: boolean;
  can_reject: boolean;
  can_rollback?: boolean;
  rollback_mode?: "instant" | "redeploy" | null;
  previous_version_id?: string | null;
  previous_version?: string | null;
  manual_rollback?: {
    owner_id: string;
    at: Timestamp;
    mode: string;
    deployment_id?: string;
  } | null;
}

export interface ReportDocument {
  kind: "replay.report";
  schema_version: 1;
  report_id: string;
  session_id: string;
  generated_at: Timestamp;
  origin: "simulation" | "live";
  execution_mode: "record_only" | "candidate_only";
  score_source: "live_version" | "recorded_probability";
  label_source: "user_supplied" | "sealed_evaluator";
  pins: {
    policy_revision_id: string;
    policy_checksum: string;
    scenario_checksum: string;
    dataset_id: string;
    dataset_digest: string;
    version_id: string;
    image_digest: string;
    seed: number;
    event_clock_start: Timestamp;
  };
  windows: {
    ordinal: number;
    starts_at: Timestamp;
    ends_at: Timestamp;
    samples: number;
    labels_observed: number;
    quality: {
      estimator: "cbpe" | "atc" | "observed";
      metric:
        | "balanced_accuracy"
        | "average_precision"
        | "roc_auc"
        | "f1"
        | "error_rate";
      value: number;
      lower: number;
      upper: number;
    } | null;
    decision: "hold" | "retrain" | "pending" | "none";
    reason: string;
  }[];
  ledger: Record<"verify" | "train" | "gate", { quota: number; used: number }>;
  cost: {
    wall_seconds: number;
    predict_calls: number;
    training_jobs: number;
    vcpu_seconds: number;
  };
  recovery: {
    status: "measured" | "not_enough_windows" | "not_applicable" | "censored";
    windows_to_recover: number | null;
  };
  missing: string[];
}

export type ReplayLabelClock =
  | {
      mode: "fixed_delay";
      delay_windows_min: number;
      delay_windows_max: number;
    }
  | { mode: "dataset_column" }
  | { mode: "never" };

export interface ReplayReportView {
  report: ReportDocument;
  details: {
    session_display_name?: string;
    session_is_default_name?: boolean;
    scenario_display_name?: string;
    windows: {
      ordinal: number;
      decisions: { action: string; reason: string }[];
      cbpe_error: number | null;
      atc_error: number | null;
      label_coverage: number;
      mean_label_delay_seconds: number | null;
    }[];
    label_clock: ReplayLabelClock;
    label_units_used: number;
    batch_dispatches?: number | null;
    candidates: CandidateView[];
    recovery_note: string | null;
  };
}

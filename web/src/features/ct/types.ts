export const windowStatuses = [
  "collecting",
  "sealed",
  "awaiting_labels",
  "decided",
  "invalid",
] as const;
export type WindowStatus = (typeof windowStatuses)[number];
export type DriftStatus = "completed" | "failed" | "skipped" | "cancelled";
export type LabelRequestStatus =
  "pending" | "fulfilled" | "rejected" | "cancelled" | "expired";
export type LabelItemStatus = "reserved" | "revealed" | "released" | "rejected";
export type DecisionAction = "keep" | "request_labels" | "hold" | "retrain";
export type LabelPurpose = "verify" | "train" | "gate";
export type BinaryLabel = "0" | "1";

interface EpisodeSettings {
  episode: string;
  mode: "live" | "replay";
  deadline: string;
  seed: number;
  window_seconds: number;
  grace_seconds: number;
  bundle_id: string;
  lock_id: string;
}

interface AutomationPair {
  snapshot_id: string;
  recipe_id: string;
}

interface Pilot {
  window_size: number;
  audit_k: number;
  m1: number;
  m2: number;
  min_positive_labels: number;
  delta_keep: number;
  delta_harm: number;
  tau_disagree: number;
  train_rows: number;
  gate_rows: number;
  pool_percent: Record<LabelPurpose, number>;
}

interface ConfigurationChoice {
  model: string;
  lock_id: string;
  bundle_id: string;
  calibration_version: string;
  threshold: number;
  pilot: Pilot;
  automation: AutomationPair | null;
}

export interface CtConfiguration {
  version: number;
  champion_id: string | null;
  champion_version: string | null;
  choices: ConfigurationChoice[];
  profiles: string[];
  missing: ("champion" | "catalog" | "drift")[];
  automation_missing: ("pair" | "watchers" | "capacity")[];
  current:
    | (EpisodeSettings &
        Omit<ConfigurationChoice, "automation"> & {
          champion_id: string | null;
          quota: Record<LabelPurpose, number>;
          snapshot_id: string | null;
          recipe_id: string | null;
          training_cpu_profile: string | null;
        })
    | null;
}

export type ConfigurationInput = EpisodeSettings &
  Record<LabelPurpose, number> & {
    expected_version: number;
    champion_id: string;
    snapshot_id?: string;
    recipe_id?: string;
    training_cpu_profile?: string;
  };

export type CtOverview =
  | { configured: false }
  | {
      configured: true;
      project_name: string;
      episode_key: string;
      episode_keys: string[];
      episode_active: boolean;
      deadline_at: string | null;
      updated_at: string;
      mode: "live" | "replay" | null;
      champion_id: string | null;
      champion_version: string | null;
      policy_version: number | null;
      policy_checksum: string | null;
      latest_window: Pick<EvidenceWindow, "id" | "ordinal" | "status"> | null;
      latest_request: Pick<LabelRequest, "id" | "purpose" | "status"> | null;
      latest_run: Pick<MaintenanceRun, "id" | "state"> | null;
    };

interface LabelCounts {
  quota: number;
  held: number;
  used: number;
  available: number;
  ledger_used: number;
}

export interface LabelBudget {
  episode_key: string;
  pools: Record<LabelPurpose, LabelCounts>;
  total: LabelCounts;
  unallocated: number;
}

export interface EvidenceWindow {
  id: string;
  ordinal: number;
  champion_id: string;
  policy_version: number;
  starts_at: string;
  ends_at: string;
  status: WindowStatus;
  sample_count: number;
  reason: string | null;
  sealed_at: string | null;
  checksum: string | null;
  estimator: { cbpe_error?: number; atc_error?: number };
  drift: {
    status?: DriftStatus;
    run_id?: string | null;
    has_drift?: boolean | null;
    drift_score?: number | null;
    reason?: string | null;
  };
}

export interface WindowDecision {
  evidence?:
    | { recorded: false }
    | {
        recorded: true;
        triggers: ("audit" | "drift" | "cbpe")[];
        round: number;
        sample_count: number;
        positive_labels: number;
        observed_error: number | null;
        interval: [number, number] | null;
        delta_harm: number | null;
        min_positive_labels: number | null;
        disagreement: number | null;
        tau_disagree: number | null;
      };
  id: string;
  action: DecisionAction;
  reason: string;
  labels: Record<LabelPurpose, number>;
  decided_at: string;
}

export interface EvidenceDetail extends EvidenceWindow {
  episode_key?: string;
  late_count: number;
  decisions: WindowDecision[];
  events?: QualityEvent[];
}

export type QualityEvent =
  | {
      kind: "label_request";
      at: string;
      request_id: string;
      purpose: LabelPurpose;
      status?: LabelRequestStatus;
      requested_count?: number;
    }
  | {
      kind: "trigger" | "gate" | "cutover" | "rollback";
      at: string;
      run_id: string;
      status?: GateStatus;
    };

export interface QualityPoint extends Pick<
  EvidenceWindow,
  "id" | "ordinal" | "champion_id" | "policy_version" | "starts_at" | "ends_at"
> {
  episode_key: string;
  policy_checksum: string;
  reference_error: number | null;
  cbpe_error: number | null;
  atc_error: number | null;
  observed_error: number | null;
  labels_observed: number;
  has_drift: boolean | null;
  drift_score: number | null;
  events: QualityEvent[];
}

export interface LabelRequest {
  id: string;
  window_id: string;
  purpose: LabelPurpose;
  status: LabelRequestStatus;
  expires_at: string | null;
}

export interface LabelRequestRow extends LabelRequest {
  requested_count: number;
}

export interface LabelItem {
  id: string;
  prediction_id: string;
  sample_key: string;
  status: LabelItemStatus;
}

export interface LabelRequestDetail extends LabelRequest {
  round: number;
  items: LabelItem[];
}

export interface EvaluatorToken {
  token: string;
  expires_at: string;
}

export interface FeedbackResult {
  id: string;
  item_id: string;
  status: "revealed";
}

export type RunState =
  | "awaiting_execution"
  | "running"
  | "awaiting_gate"
  | "awaiting_update"
  | "verifying_cutover"
  | "applied"
  | "held"
  | "failed"
  | "expired"
  | "superseded"
  | "rolled_back";
export type StepName =
  | "snapshot"
  | "training"
  | "build"
  | "staging"
  | "baseline"
  | "gate"
  | "update"
  | "verify_runtime";
export type StepStatus =
  | "pending"
  | "dispatched"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "unknown";
export type GateStatus =
  "pending" | "running" | "pass" | "fail" | "hold" | "error";

export interface MaintenanceRun {
  id: string;
  display_name?: string;
  is_default_name?: boolean;
  state: RunState;
  reason: string;
  decision_id: string;
  window_id: string;
  created_at: string;
  completed_at: string | null;
  cutover_at: string | null;
  training_job_id: string | null;
  training_job_display_name?: string | null;
  build_id: string | null;
  build_display_name?: string | null;
  candidate_id: string | null;
  deployment_id: string | null;
  deployment_display_name?: string | null;
  previous_deployment_id: string | null;
  previous_deployment_display_name?: string | null;
  expected_deployment_id: string | null;
  expected_champion_id: string | null;
  dataset_snapshot_id: string | null;
}

export interface MaintenanceStep {
  public_id: string;
  step: StepName;
  attempt_number: number;
  status: StepStatus;
  started_at: string | null;
  completed_at: string | null;
}

export interface EvaluationGate {
  id: string;
  status: GateStatus;
  reason: string;
  metric: string;
  candidate: number | null;
  champion: number | null;
  margin: number | null;
  historical: {
    candidate?: { primary: number };
    champion?: { primary: number };
  };
  checksum: string;
}

export interface MaintenanceRunDetail extends MaintenanceRun {
  steps: MaintenanceStep[];
  gate: EvaluationGate | null;
  can_approve?: boolean;
  can_reject?: boolean;
  can_rollback?: boolean;
  rollback_mode?: "instant" | "redeploy" | null;
  previous_version?: string | null;
  cutover_mode?: string | null;
  cutover_source?: string | null;
}

export interface InboxItem {
  item_id: string;
  request_id: string;
  window_id: string;
  prediction_id: string;
  purpose: LabelPurpose;
  status: "reserved" | "revealed" | "expired";
  predicted_at: string;
  expires_at: string | null;
  class_mapping: Record<string, string>;
  true_label: string | null;
  revealed_at: string | null;
}

export interface LabelingInboxResponse {
  counts: { pending: number; revealed: number; expired: number };
  count: number;
  page: number;
  page_size: number;
  results: InboxItem[];
}

export interface FeedbackUploadResponse {
  total_rows: number;
  accepted: number;
  duplicate: number;
  late: number;
  not_found: number;
  invalid: number;
  errors: { row: number; prediction_id: string; code: string; message: string }[];
}

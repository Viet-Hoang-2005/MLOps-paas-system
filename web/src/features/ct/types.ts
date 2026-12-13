export type WindowStatus =
  "collecting" | "sealed" | "awaiting_labels" | "decided" | "invalid";
export type DriftStatus = "completed" | "failed" | "skipped" | "cancelled";
export type LabelRequestStatus =
  "pending" | "fulfilled" | "rejected" | "cancelled" | "expired";
export type LabelItemStatus = "reserved" | "revealed" | "released" | "rejected";
export type DecisionAction = "keep" | "request_labels" | "hold" | "retrain";
export type LabelPurpose = "verify" | "train" | "gate";
export type BinaryLabel = "0" | "1";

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
  late_count: number;
  decisions: WindowDecision[];
}

export type QualityEvent =
  | {
      kind: "label_request";
      at: string;
      request_id: string;
      purpose: LabelPurpose;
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
  state: RunState;
  reason: string;
  decision_id: string;
  window_id: string;
  created_at: string;
  completed_at: string | null;
  cutover_at: string | null;
  training_job_id: string | null;
  build_id: string | null;
  candidate_id: string | null;
  deployment_id: string | null;
  previous_deployment_id: string | null;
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
}

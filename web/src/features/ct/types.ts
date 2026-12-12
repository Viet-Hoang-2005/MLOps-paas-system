export type WindowStatus =
  "collecting" | "sealed" | "awaiting_labels" | "decided" | "invalid";
export type DriftStatus = "completed" | "failed" | "skipped" | "cancelled";
export type LabelRequestStatus =
  "pending" | "fulfilled" | "rejected" | "cancelled" | "expired";
export type LabelItemStatus = "reserved" | "revealed" | "released" | "rejected";
export type DecisionAction = "keep" | "request_labels" | "hold" | "retrain";
export type LabelPurpose = "verify" | "train" | "gate";
export type BinaryLabel = "0" | "1";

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

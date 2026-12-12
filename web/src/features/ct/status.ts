import type { SemanticTone } from "@/shared/types";
import type {
  DecisionAction,
  DriftStatus,
  GateStatus,
  LabelItemStatus,
  LabelRequestStatus,
  RunState,
  StepStatus,
  WindowStatus,
} from "./types";

export type CtStatus =
  | WindowStatus
  | DriftStatus
  | LabelRequestStatus
  | LabelItemStatus
  | DecisionAction
  | RunState
  | StepStatus
  | GateStatus;

export const ctStatusTone = {
  collecting: "info",
  sealed: "success",
  awaiting_labels: "warning",
  decided: "success",
  invalid: "danger",
  completed: "success",
  skipped: "neutral",
  pending: "info",
  fulfilled: "success",
  rejected: "danger",
  cancelled: "neutral",
  expired: "warning",
  reserved: "info",
  revealed: "success",
  released: "neutral",
  keep: "success",
  request_labels: "info",
  hold: "warning",
  retrain: "info",
  awaiting_execution: "info",
  running: "info",
  awaiting_gate: "info",
  awaiting_update: "info",
  verifying_cutover: "info",
  applied: "success",
  held: "warning",
  failed: "danger",
  superseded: "neutral",
  rolled_back: "warning",
  dispatched: "info",
  succeeded: "success",
  unknown: "warning",
  pass: "success",
  fail: "danger",
  error: "danger",
} satisfies Record<CtStatus, SemanticTone>;

export const labelRequestStatuses = [
  "pending",
  "fulfilled",
  "rejected",
  "cancelled",
  "expired",
] as const satisfies readonly LabelRequestStatus[];

export const activeRun = (run: { state: RunState }) =>
  [
    "awaiting_execution",
    "running",
    "awaiting_gate",
    "awaiting_update",
    "verifying_cutover",
  ].includes(run.state);

export const activeWindow = (window: { status: WindowStatus }) =>
  window.status !== "decided" && window.status !== "invalid";

import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import type {
  BlockedFeature,
  Issue,
  PolicyDocument,
  ReplayLabelClock,
} from "@/features/ct/workspaceTypes";
import type { ExecutionMode, ReplayMode } from "./replayApi";

export type MatrixState =
  | "ready"
  | "running"
  | "pausing"
  | "paused"
  | "stopping"
  | "stopped"
  | "completed"
  | "failed";

export type MatrixCellState =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "stopped";

export type MatrixAction =
  | "start"
  | "pause"
  | "resume"
  | "stop"
  | "retry_failed";

export type ComparisonMetric =
  | "mean_observed_error"
  | "total_labels_used"
  | "retrain_triggers"
  | "label_coverage"
  | "wall_seconds"
  | "vcpu_seconds";

export const comparisonMetrics: readonly ComparisonMetric[] = [
  "mean_observed_error",
  "total_labels_used",
  "retrain_triggers",
  "label_coverage",
  "wall_seconds",
  "vcpu_seconds",
];

export interface PolicyTemplate {
  id: string;
  version: string;
  name: string;
  description: string;
  checksum: string;
  document: PolicyDocument;
  descriptions: Record<string, string>;
  provenance: string;
}

export interface PolicyTemplateList {
  version: string;
  templates: PolicyTemplate[];
}

export interface MatrixScenarioVariant {
  key: string;
  title: string;
  execution_mode: ExecutionMode;
  scoring: {
    source: "live_version";
    batch_size: number;
    max_concurrency: number;
  };
  event_clock: { start_at: string; seconds_per_sample: number };
  label_clock: ReplayLabelClock;
  pace: { mode: ReplayMode; window_wall_seconds: number };
  limits: {
    max_rows: number;
    max_windows: number;
    max_predictions: number;
    deadline_at: string | null;
    max_wall_seconds: number;
  };
}

export interface MatrixCreatePayload {
  title: string;
  description?: string;
  policy_revision_ids: string[];
  baseline_policy_revision_id: string;
  scenario_variants: MatrixScenarioVariant[];
  seeds: number[];
}

export interface MatrixPreviewCell {
  ordinal: number;
  policy_revision_id: string;
  policy_revision_number: number;
  policy_title: string;
  scenario_key: string;
  scenario_title: string;
  seed: number;
  valid: boolean;
  errors: Issue[];
  blocked: BlockedFeature[];
  windows: { count: number; full: number; partial_rows: number } | null;
  predictions: number | null;
  label_quota: { verify: number; train: number; gate: number } | null;
  estimate: { wall_seconds: number; vcpu_seconds: number } | null;
  checksum: string | null;
}

export interface MatrixPreviewResponse {
  valid: boolean;
  errors: Issue[];
  blocked: BlockedFeature[];
  compatibility: {
    compatible: boolean;
    dataset_id: string | null;
    version_id: string | null;
    window_size: number | null;
    total_rows: number | null;
    total_windows: number | null;
    score_source: string | null;
  };
  cell_count: number;
  max_cells: number;
  estimate: {
    total_windows: number;
    total_predictions: number;
    total_label_quota: { verify: number; train: number; gate: number };
    wall_seconds: number;
    vcpu_seconds: number;
  } | null;
  cells: MatrixPreviewCell[];
  checksum: string | null;
}

export interface MeanSd {
  mean: number | null;
  sd: number | null;
  n: number;
}

export interface SessionSummary {
  session_id: string;
  state: string;
  seed: number;
  score_source: string;
  window_count: number;
  total_windows: number;
  samples: number;
  labels_observed: number;
  label_coverage: number | null;
  mean_observed_error: number | null;
  mean_cbpe_error: number | null;
  mean_atc_error: number | null;
  mean_label_delay_seconds: number | null;
  total_labels_used: number;
  retrain_triggers: number;
  hold_decisions: number;
  keep_decisions: number;
  candidates_total: number;
  candidates_passed: number;
  candidates_rejected: number;
  candidates_gate_held?: number;
  candidates_gate_errors?: number;
  candidates_not_evaluated?: number;
  wall_seconds: number;
  predict_calls: number;
  batch_dispatches?: number | null;
  training_jobs: number;
  vcpu_seconds: number;
  recovery_status: string;
}

export interface MatrixCellView {
  id: string;
  ordinal: number;
  policy_revision_id: string;
  policy_title: string;
  policy_revision_number: number;
  scenario_key: string;
  scenario_title: string;
  seed: number;
  scenario_id: string;
  scenario_display_name?: string;
  session_id: string | null;
  session_display_name?: string | null;
  session_state: string | null;
  state: MatrixCellState;
  error: string | null;
  summary: SessionSummary | null;
}

export interface MatrixAggregatedRow {
  policy_revision_id: string;
  policy_title: string;
  policy_revision_number: number | null;
  scenario_key: string;
  scenario_title: string;
  seed_count: number;
  seeds: number[];
  metrics: Record<ComparisonMetric, MeanSd>;
}

export interface MatrixPairedRow {
  baseline_policy_id: string;
  policy_revision_id: string;
  policy_title: string;
  policy_revision_number: number | null;
  scenario_key: string;
  scenario_title: string;
  paired_seeds: number[];
  n_pairs: number;
  deltas: Record<ComparisonMetric, MeanSd>;
}

export interface MatrixComparison {
  compatibility: {
    compatible: boolean;
    incompatibilities: {
      session_id: string;
      field: string;
      expected: unknown;
      actual: unknown;
    }[];
    pins: Record<string, unknown> | null;
  };
  baseline_policy_id: string | null;
  aggregated: MatrixAggregatedRow[];
  paired: MatrixPairedRow[];
}

export interface MatrixView {
  id: string;
  display_name?: string;
  is_default_name?: boolean;
  project_id: string;
  title: string;
  description: string;
  state: MatrixState;
  version: number;
  checksum: string;
  error: string | null;
  baseline_policy_revision_id: string;
  spec: {
    policy_revision_ids: string[];
    baseline_policy_revision_id: string;
    scenario_variants: MatrixScenarioVariant[];
    seeds: number[];
    common_pins: Record<string, unknown>;
    estimate: MatrixPreviewResponse["estimate"];
  };
  counts: {
    total: number;
    queued: number;
    running: number;
    completed: number;
    failed: number;
    stopped: number;
  };
  allowed_actions: MatrixAction[];
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  cells?: MatrixCellView[];
  comparison?: MatrixComparison;
}

export interface CompareRunsResponse extends MatrixComparison {
  sessions: {
    session_id: string;
    session_display_name?: string;
    scenario_title: string;
    policy_revision_id: string;
    policy_title: string;
    policy_revision_number: number | null;
    seed: number;
    state: string;
    summary: SessionSummary;
  }[];
}

export const matrixFinished = (state: MatrixState) =>
  ["stopped", "completed", "failed"].includes(state);

const projectMatrices = (id: string) =>
  controlPlaneURL(`/projects/${id}/replay/matrices/`);
const experimentsBase = controlPlaneURL("/experiments/");

export const matrixApi = {
  templates: async (projectId: string, signal?: AbortSignal) =>
    (
      await apiClient.get<PolicyTemplateList>(
        controlPlaneURL(`/projects/${projectId}/ct/configurations/templates/`),
        { signal },
      )
    ).data,
  list: async (projectId: string, signal?: AbortSignal) =>
    (await apiClient.get<MatrixView[]>(projectMatrices(projectId), { signal }))
      .data,
  preview: async (projectId: string, payload: MatrixCreatePayload) =>
    (
      await apiClient.post<MatrixPreviewResponse>(
        `${projectMatrices(projectId)}preview/`,
        payload,
      )
    ).data,
  create: async (
    projectId: string,
    payload: MatrixCreatePayload,
    key: string,
  ) =>
    (
      await apiClient.post<MatrixView>(projectMatrices(projectId), payload, {
        headers: { "Idempotency-Key": key },
      })
    ).data,
  detail: async (
    matrixId: string,
    baselinePolicyId?: string,
    signal?: AbortSignal,
  ) =>
    (
      await apiClient.get<MatrixView>(
        `${experimentsBase}matrices/${matrixId}/`,
        {
          signal,
          params: baselinePolicyId
            ? { baseline_policy_id: baselinePolicyId }
            : undefined,
        },
      )
    ).data,
  command: async (matrix: MatrixView, action: MatrixAction) =>
    (
      await apiClient.post<MatrixView>(
        `${experimentsBase}matrices/${matrix.id}/${action}/`,
        { expected_version: matrix.version },
        {
          headers: {
            "Idempotency-Key": `${matrix.id}-${matrix.version}-${action}`,
          },
        },
      )
    ).data,
  renameMatrix: async (matrixId: string, displayName: string | null) =>
    (
      await apiClient.patch<MatrixView>(
        `${experimentsBase}matrices/${matrixId}/metadata/`,
        { display_name: displayName },
      )
    ).data,
  exportMatrix: async (
    matrixId: string,
    format: "json" | "csv",
    baselinePolicyId?: string,
  ) => {
    const response = await apiClient.get<Blob>(
      `${experimentsBase}matrices/${matrixId}/`,
      {
        params: {
          download: format,
          ...(baselinePolicyId ? { baseline_policy_id: baselinePolicyId } : {}),
        },
        responseType: "blob",
      },
    );
    const url = URL.createObjectURL(response.data);
    const link = document.createElement("a");
    link.href = url;
    link.download = `matrix-${matrixId}.${format}`;
    link.click();
    URL.revokeObjectURL(url);
  },
  compareSessions: async (sessionIds: string[], baselinePolicyId?: string) =>
    (
      await apiClient.post<CompareRunsResponse>(
        `${experimentsBase}replays/compare/`,
        {
          session_ids: sessionIds,
          ...(baselinePolicyId ? { baseline_policy_id: baselinePolicyId } : {}),
        },
      )
    ).data,
};

import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import type { BlockedFeature, Issue } from "./types";

export type ReplayMode = "step" | "continuous";
export type ReplayAction = "start" | "advance" | "pause" | "resume" | "stop";
export type ExecutionMode = "record_only" | "candidate_only";

export interface ScenarioDocument {
  kind: "replay.scenario";
  schema_version: 1;
  title: string;
  seed: number;
  bindings: {
    policy_revision_id: string;
    dataset_id: string;
    champion_version_id: string;
  };
  scoring: {
    source: "live_version";
    batch_size: number;
    max_concurrency: number;
  };
  event_clock: { start_at: string; seconds_per_sample: number };
  label_clock:
    | {
        mode: "fixed_delay";
        delay_windows_min: number;
        delay_windows_max: number;
      }
    | { mode: "dataset_column" };
  pace: { mode: ReplayMode; window_wall_seconds: number };
  limits: {
    max_rows: number;
    max_windows: number;
    max_predictions: number;
    deadline_at: string | null;
    max_wall_seconds: number;
  };
  isolation: "isolated";
  execution_mode: ExecutionMode;
}

export interface ReplayPreview {
  valid: boolean;
  errors: Issue[];
  blocked: BlockedFeature[];
  event_range: { start_at: string; end_at: string } | null;
  windows: { count: number; full: number; partial_rows: number } | null;
  predictions: number | null;
  label_quota: { verify: number; train: number; gate: number } | null;
  estimate: { wall_seconds: number; vcpu_seconds: number } | null;
  checksum: string | null;
}

export interface ReplaySession {
  id: string;
  project_id: string;
  scenario_id: string;
  run_number: number;
  state:
    | "ready"
    | "running"
    | "pausing"
    | "paused"
    | "stopping"
    | "stopped"
    | "completed"
    | "failed";
  mode: ReplayMode;
  version: number;
  cursor: number;
  total_windows: number;
  allowed_actions: ReplayAction[];
  wait_reason: string | null;
  error: string | null;
  run_id: string | null;
  execution: { episode_key: string };
}

export const replayFinished = (row: ReplaySession) =>
  ["stopped", "completed", "failed"].includes(row.state);

const base = controlPlaneURL("/experiments/");
const scenarios = (id: string) =>
  controlPlaneURL(`/projects/${id}/replay/scenarios/`);
const replays = `${base}replays/`;

export const replayApi = {
  scenarios: async (id: string, signal: AbortSignal) =>
    (
      await apiClient.get<{ id: string; document: ScenarioDocument }[]>(
        scenarios(id),
        { signal },
      )
    ).data,
  preview: async (id: string, document: ScenarioDocument) =>
    (
      await apiClient.post<ReplayPreview>(`${scenarios(id)}preview/`, {
        document,
      })
    ).data,
  save: async (id: string, document: ScenarioDocument) =>
    (await apiClient.post<{ id: string }>(scenarios(id), { document })).data,
  sessions: async (id: string, signal: AbortSignal) => {
    const { data } = await apiClient.get<{ sessions: ReplaySession[] }>(
      replays,
      { signal },
    );
    return data.sessions.filter(
      (row) => row.project_id === id && !!row.scenario_id,
    );
  },
  start: async (
    scenario_id: string,
    mode: ReplayMode,
    rerun_of_session_id: string | null,
    key: string,
  ) =>
    (
      await apiClient.post<ReplaySession>(
        replays,
        { scenario_id, mode, rerun_of_session_id },
        {
          headers: { "Idempotency-Key": key },
        },
      )
    ).data,
  command: async (row: ReplaySession, action: ReplayAction) =>
    (
      await apiClient.post<ReplaySession>(
        `${replays}${row.id}/${action}/`,
        { expected_version: row.version },
        {
          headers: { "Idempotency-Key": `${row.id}-${row.version}-${action}` },
        },
      )
    ).data,
};

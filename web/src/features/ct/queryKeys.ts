import type { LabelRequestStatus } from "./types";

const all = ["ct"] as const;
const project = (projectId: string) => [...all, projectId] as const;

export const ctQueryKeys = {
  all,
  project,
  configurationAccess: (id: string) =>
    [...project(id), "configuration-access"] as const,
  setup: (id: string, version?: string) =>
    [...project(id), "setup", version ?? "champion"] as const,
  liveStatus: (id: string) => [...project(id), "live-status"] as const,
  labelingInbox: (id: string, status: string, purpose: string, page: number) =>
    [...project(id), "labeling-inbox", status, purpose, page] as const,
  datasets: (id: string) => [...project(id), "datasets"] as const,
  datasetDetail: (id: string, snapshot: string) =>
    [...project(id), "dataset-detail", snapshot] as const,
  datasetErrors: (id: string, snapshot: string) =>
    [...project(id), "dataset-errors", snapshot] as const,
  datasetSchema: (id: string, version: string) =>
    [...project(id), "dataset-schema", version] as const,
  datasetLocalPreview: (id: string, key: string) =>
    [...project(id), "dataset-local-preview", key] as const,
  datasetArtifactPreview: (id: string, artifactId: string, checksum: string) =>
    [...project(id), "dataset-artifact-preview", artifactId, checksum] as const,
  revisions: (id: string) => [...project(id), "revisions"] as const,
  templates: (id: string) => [...project(id), "templates"] as const,
  revisionDiff: (id: string, from: string, to: string) =>
    [...project(id), "revision-diff", from, to] as const,
  baseline: (id: string, revision: string) =>
    [...project(id), "baseline", revision] as const,
  replayScenarios: (id: string) =>
    [...project(id), "replay-scenarios"] as const,
  replaySessions: (id: string) => [...project(id), "replay-sessions"] as const,
  replayMatrices: (id: string) => [...project(id), "replay-matrices"] as const,
  replayMatrixDetail: (id: string, matrixId: string, baseline?: string) =>
    [...project(id), "replay-matrix", matrixId, baseline ?? "default"] as const,
  recipes: (id: string) => [...project(id), "recipes"] as const,
  candidate: (id: string, session: string) =>
    [...project(id), "candidate", session] as const,
  replayReport: (id: string, session: string) =>
    [...project(id), "replay-report", session] as const,
  configuration: (id: string) => [...project(id), "configuration"] as const,
  overview: (id: string, episode?: string) =>
    [...project(id), "overview", episode] as const,
  budgets: (id: string, episode: string) =>
    [...project(id), "budgets", episode] as const,
  qualityHistory: (id: string, page: number, episodeKey?: string) =>
    [...project(id), "quality-history", episodeKey, page] as const,
  windows: (id: string, page: number, episodeKey?: string) =>
    [...project(id), "windows", episodeKey, page] as const,
  window: (id: string, windowId: string) =>
    [...project(id), "window", windowId] as const,
  requests: (
    id: string,
    page: number,
    status: LabelRequestStatus | "all",
    episodeKey?: string,
  ) => [...project(id), "requests", episodeKey, status, page] as const,
  request: (id: string, requestId: string) =>
    [...project(id), "request", requestId] as const,
  runs: (id: string, page: number, episodeKey?: string) =>
    [...project(id), "runs", episodeKey, page] as const,
  run: (id: string, runId: string) => [...project(id), "run", runId] as const,
};

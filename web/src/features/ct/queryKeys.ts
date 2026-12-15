import type { LabelRequestStatus } from "./types";

const all = ["ct"] as const;
const project = (projectId: string) => [...all, projectId] as const;

export const ctQueryKeys = {
  all,
  project,
  selfService: (id: string, tenant: string) =>
    [...project(id), "self-service", tenant] as const,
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

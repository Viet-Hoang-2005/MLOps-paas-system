import type { LabelRequestStatus } from "./types";

const all = ["ct"] as const;
const project = (projectId: string) => [...all, projectId] as const;

export const ctQueryKeys = {
  all,
  project,
  windows: (id: string, page: number) =>
    [...project(id), "windows", page] as const,
  window: (id: string, windowId: string) =>
    [...project(id), "window", windowId] as const,
  requests: (id: string, page: number, status: LabelRequestStatus | "all") =>
    [...project(id), "requests", status, page] as const,
  request: (id: string, requestId: string) =>
    [...project(id), "request", requestId] as const,
  runs: (id: string, page: number) => [...project(id), "runs", page] as const,
  run: (id: string, runId: string) => [...project(id), "run", runId] as const,
};

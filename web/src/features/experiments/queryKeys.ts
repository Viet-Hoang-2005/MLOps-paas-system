import type { Filters } from "./types";
const all = ["experiments", "benchmarks"] as const;
const replays = ["experiments", "replays"] as const;
const resilience = ["experiments", "resilience"] as const;
export const experimentsQueryKeys = {
  resilienceAll: resilience,
  resilience: (filters: Record<string, string>) =>
    [...resilience, filters] as const,
  resilienceOperator: () => [...resilience, "operator"] as const,
  resilienceRun: (id: string) => [...resilience, "run", id] as const,
  all,
  replays,
  replay: (id: string) => [...replays, id] as const,
  results: (id: string, filters: Filters) =>
    [...all, id, "results", filters] as const,
  cell: (id: string, cellId: string) => [...all, id, "cells", cellId] as const,
};

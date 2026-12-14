import type { Filters } from "./types";
const all = ["experiments", "benchmarks"] as const;
const replays = ["experiments", "replays"] as const;
export const experimentsQueryKeys = {
  all,
  replays,
  replay: (id: string) => [...replays, id] as const,
  results: (id: string, filters: Filters) =>
    [...all, id, "results", filters] as const,
  cell: (id: string, cellId: string) => [...all, id, "cells", cellId] as const,
};

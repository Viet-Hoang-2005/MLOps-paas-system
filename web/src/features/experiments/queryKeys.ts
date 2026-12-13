import type { Filters } from "./types";
const all = ["experiments", "benchmarks"] as const;
export const experimentsQueryKeys = {
  all,
  results: (id: string, filters: Filters) =>
    [...all, id, "results", filters] as const,
  cell: (id: string, cellId: string) => [...all, id, "cells", cellId] as const,
};

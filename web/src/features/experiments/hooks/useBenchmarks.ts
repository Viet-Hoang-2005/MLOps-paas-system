import { useQuery } from "@tanstack/react-query";
import { experimentsApi } from "@/features/experiments/api/experimentsApi";
import { experimentsQueryKeys } from "@/features/experiments/queryKeys";

export function useBenchmarks() {
  return useQuery({
    queryKey: experimentsQueryKeys.all,
    queryFn: ({ signal }) => experimentsApi.list(signal),
  });
}

// A seed changes the paired sample. Only Replay can recompute its mean and SD.
export function useResults(id: string, params: URLSearchParams) {
  const filters = {
    model: params.get("model") || undefined,
    scenario: params.get("scenario") || undefined,
    variant: params.get("variant") || undefined,
    policy: params.get("policy") || undefined,
    seed: params.get("seed") ? Number(params.get("seed")) : undefined,
  };
  return useQuery({
    queryKey: experimentsQueryKeys.results(id, filters),
    queryFn: ({ signal }) => experimentsApi.results(id, filters, signal),
  });
}

export function useCell(id: string, cellId: string) {
  return useQuery({
    queryKey: experimentsQueryKeys.cell(id, cellId),
    queryFn: ({ signal }) => experimentsApi.cell(id, cellId, signal),
  });
}

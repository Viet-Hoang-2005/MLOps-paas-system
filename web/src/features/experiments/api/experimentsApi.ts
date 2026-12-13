import { isAxiosError } from "axios";
import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import type {
  Benchmark,
  BenchmarkResults,
  CellDetail,
  Filters,
} from "@/features/experiments/types";

const base = controlPlaneURL("/experiments/benchmarks/");
export const accessDenied = (error: unknown) =>
  isAxiosError(error) && [401, 403].includes(error.response?.status ?? 0);

export const experimentsApi = {
  async list(signal: AbortSignal) {
    const { data } = await apiClient.get<Benchmark[]>(base, { signal });
    if (!Array.isArray(data)) throw new Error();
    return data;
  },
  async results(id: string, params: Filters, signal: AbortSignal) {
    return (
      await apiClient.get<BenchmarkResults>(
        base + encodeURIComponent(id) + "/results/",
        { params, signal },
      )
    ).data;
  },
  async cell(id: string, cellId: string, signal: AbortSignal) {
    return (
      await apiClient.get<CellDetail>(
        base +
          encodeURIComponent(id) +
          "/cells/" +
          encodeURIComponent(cellId) +
          "/",
        { signal },
      )
    ).data;
  },
};

import { isAxiosError } from "axios";
import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import type {
  Benchmark,
  BenchmarkResults,
  CellDetail,
  Filters,
  ResilienceDetail,
  ResilienceExecution,
  ResilienceOperatorOverview,
  ResilienceResults,
} from "@/features/experiments/types";

const base = controlPlaneURL("/experiments/benchmarks/");
const resilience = controlPlaneURL("/experiments/resilience/");
export const accessDenied = (error: unknown) =>
  isAxiosError(error) && [401, 403].includes(error.response?.status ?? 0);

export const experimentsApi = {
  async resilience(params: Record<string, string>, signal: AbortSignal) {
    const { data } = await apiClient.get<ResilienceResults>(resilience, {
      params,
      signal,
    });
    if (!Array.isArray(data?.runs) || !Array.isArray(data.aggregates))
      throw new Error();
    return data;
  },
  async resilienceRun(id: string, signal: AbortSignal) {
    const { data } = await apiClient.get<ResilienceDetail>(
      resilience + encodeURIComponent(id) + "/",
      { signal },
    );
    if (!data?.id || !Array.isArray(data.probes) || !data.grafana_range)
      throw new Error();
    return data;
  },
  async resilienceOperator(signal?: AbortSignal) {
    return (
      await apiClient.get<ResilienceOperatorOverview>(`${resilience}operator/`, {
        signal,
      })
    ).data;
  },
  async startResilienceExecution(payload: {
    project_id: string;
    variant: string;
    seed: number;
    revision: string;
    warmup: boolean;
  }) {
    return (
      await apiClient.post<ResilienceExecution>(
        `${resilience}operator/executions/`,
        payload,
      )
    ).data;
  },
  async stopResilienceExecution(executionId: string) {
    return (
      await apiClient.post<ResilienceExecution>(
        `${resilience}operator/executions/${encodeURIComponent(executionId)}/stop/`,
        {},
      )
    ).data;
  },
  async confirmResilienceCleanup(executionId: string, note: string) {
    return (
      await apiClient.post<ResilienceExecution>(
        `${resilience}operator/executions/${encodeURIComponent(executionId)}/confirm-cleanup/`,
        { note },
      )
    ).data;
  },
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

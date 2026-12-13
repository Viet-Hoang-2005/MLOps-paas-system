import { deploymentQueryKeys } from "@/features/deployments/queryKeys";
import { useQuery } from "@tanstack/react-query";
import { ctApi, CtDisabledError, isCtNotFound } from "@/features/ct/api/ctApi";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { activeRun, activeWindow } from "@/features/ct/status";
import { getDeployment } from "@/features/deployments/api/lifecycleApi";
import { getTrainingJob } from "@/features/training/api/trainingApi";
import { trainingQueryKeys } from "@/features/training/queryKeys";
import type { LabelRequestStatus } from "@/features/ct/types";

const interval = 5_000;
const ctOptions = {
  staleTime: 0,
  retry: (failures: number, error: unknown) =>
    !(error instanceof CtDisabledError) && !isCtNotFound(error) && failures < 2,
};

export function useEvidenceWindows(projectId: string, page: number) {
  return useQuery({
    queryKey: ctQueryKeys.windows(projectId, page),
    queryFn: ({ signal }) => ctApi.windows(projectId, page, signal),
    ...ctOptions,
    refetchInterval: ({ state: { data } }) =>
      data && (!data.results.length || data.results.some(activeWindow))
        ? interval
        : false,
  });
}

export function useEvidenceWindow(projectId: string, id: string) {
  return useQuery({
    queryKey: ctQueryKeys.window(projectId, id),
    queryFn: ({ signal }) => ctApi.window(projectId, id, signal),
    ...ctOptions,
    refetchInterval: ({ state: { data } }) =>
      data && activeWindow(data) ? interval : false,
  });
}

export function useLabelRequests(
  projectId: string,
  page: number,
  status: LabelRequestStatus | "all",
) {
  return useQuery({
    queryKey: ctQueryKeys.requests(projectId, page, status),
    queryFn: ({ signal }) => ctApi.requests(projectId, page, status, signal),
    ...ctOptions,
    refetchInterval: ({ state: { data } }) =>
      data && (status === "pending" || status === "all") ? interval : false,
  });
}

export function useLabelRequest(projectId: string, id: string) {
  return useQuery({
    queryKey: ctQueryKeys.request(projectId, id),
    queryFn: ({ signal }) => ctApi.request(projectId, id, signal),
    ...ctOptions,
    refetchInterval: ({ state: { data } }) =>
      data?.status === "pending" ? interval : false,
  });
}

export function useMaintenanceRuns(projectId: string, page: number) {
  return useQuery({
    queryKey: ctQueryKeys.runs(projectId, page),
    queryFn: ({ signal }) => ctApi.runs(projectId, page, signal),
    ...ctOptions,
    refetchInterval: ({ state: { data } }) =>
      data && (!data.results.length || data.results.some(activeRun))
        ? interval
        : false,
  });
}

export function useMaintenanceRun(projectId: string, id: string) {
  return useQuery({
    queryKey: ctQueryKeys.run(projectId, id),
    queryFn: ({ signal }) => ctApi.run(projectId, id, signal),
    ...ctOptions,
    refetchInterval: ({ state: { data } }) =>
      data && activeRun(data) ? interval : false,
  });
}

export function useRunTrainingJob(id: string | null) {
  return useQuery({
    queryKey: trainingQueryKeys.job(id ?? ""),
    queryFn: () => getTrainingJob(id!),
    enabled: Boolean(id),
  });
}

export function usePreviousDeployment(id: string | null) {
  return useQuery({
    queryKey: deploymentQueryKeys.deployment(id ?? ""),
    queryFn: () => getDeployment(id!),
    enabled: Boolean(id),
  });
}

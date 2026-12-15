import { deploymentDetailOptions } from "@/features/deployments/queryOptions";
import { useTrainingJob } from "@/features/training/hooks/useTrainingJob";

import { useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ctApi, CtDisabledError, isCtNotFound } from "@/features/ct/api/ctApi";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { activeRun, activeWindow } from "@/features/ct/status";

import type {
  ConfigurationInput,
  LabelRequestStatus,
} from "@/features/ct/types";

const interval = 5_000;
const ctOptions = {
  staleTime: 0,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: true,
  retry: (failures: number, error: unknown) => canPoll(error) && failures < 2,
};

export function useConfiguration(projectId: string) {
  const client = useQueryClient();
  const last = useRef<{ body: string; key: string } | null>(null);
  const query = useQuery({
    queryKey: ctQueryKeys.configuration(projectId),
    queryFn: ({ signal }) => ctApi.configuration(projectId, signal),
    ...ctOptions,
  });
  const save = useMutation({
    mutationFn: (input: ConfigurationInput) => {
      const body = JSON.stringify(input);
      if (last.current?.body !== body)
        last.current = { body, key: crypto.randomUUID() };
      return ctApi.configure(projectId, input, last.current.key);
    },
    onSuccess: () =>
      client.invalidateQueries({ queryKey: ctQueryKeys.project(projectId) }),
  });
  return { query, save };
}

export function useCtOverview(
  projectId: string,
  episode: string | undefined,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ctQueryKeys.overview(projectId, episode),
    queryFn: ({ signal }) => ctApi.overview(projectId, episode, signal),
    enabled,
    ...ctOptions,
    refetchInterval: ({ state: { data, error } }) =>
      data?.configured && data.episode_active && canPoll(error)
        ? interval
        : false,
  });
}

export function useLabelBudgets(
  projectId: string,
  episode: string,
  active: boolean,
) {
  return useQuery({
    queryKey: ctQueryKeys.budgets(projectId, episode),
    queryFn: ({ signal }) => ctApi.budgets(projectId, episode, signal),
    ...ctOptions,
    refetchInterval: ({ state }) =>
      active && canPoll(state.error) ? interval : false,
  });
}

function canPoll(error: unknown) {
  return !(error instanceof CtDisabledError) && !isCtNotFound(error);
}

function listPoll<T>(
  data: { episode_active?: boolean; results: T[] } | undefined,
  error: unknown,
  page: number,
  active: (row: T) => boolean,
) {
  if (!data || !canPoll(error) || data.episode_active === false) return false;
  if (page === 1 && (data.episode_active || !data.results.length))
    return interval;
  return data.results.some(active) ? interval : false;
}

export function useQualityHistory(
  projectId: string,
  page: number,
  episodeKey?: string,
) {
  return useQuery({
    queryKey: ctQueryKeys.qualityHistory(projectId, page, episodeKey),
    queryFn: ({ signal }) =>
      ctApi.qualityHistory(projectId, page, signal, episodeKey),
    ...ctOptions,
    refetchInterval: ({ state: { data, error } }) =>
      data?.episode_active && canPoll(error) ? interval : false,
  });
}

export function useEvidenceWindows(
  projectId: string,
  page: number,
  episodeKey?: string,
  replayActive?: boolean,
) {
  return useQuery({
    queryKey: ctQueryKeys.windows(projectId, page, episodeKey),
    queryFn: ({ signal }) => ctApi.windows(projectId, page, signal, episodeKey),
    ...ctOptions,
    refetchInterval: ({ state }) =>
      replayActive && canPoll(state.error)
        ? interval
        : listPoll(state.data, state.error, page, activeWindow),
  });
}

export function useEvidenceWindow(projectId: string, id: string) {
  return useQuery({
    queryKey: ctQueryKeys.window(projectId, id),
    queryFn: ({ signal }) => ctApi.window(projectId, id, signal),
    ...ctOptions,
    refetchInterval: ({ state: { data, error } }) =>
      canPoll(error) && data && activeWindow(data) ? interval : false,
  });
}

export function useLabelRequests(
  projectId: string,
  page: number,
  status: LabelRequestStatus | "all",
  episodeKey?: string,
) {
  return useQuery({
    queryKey: ctQueryKeys.requests(projectId, page, status, episodeKey),
    queryFn: ({ signal }) =>
      ctApi.requests(projectId, page, status, signal, episodeKey),
    ...ctOptions,
    refetchInterval: ({ state: { data, error } }) =>
      data &&
      canPoll(error) &&
      data.episode_active !== false &&
      (status === "pending" || status === "all")
        ? interval
        : false,
  });
}

export function useLabelRequest(projectId: string, id: string) {
  return useQuery({
    queryKey: ctQueryKeys.request(projectId, id),
    queryFn: ({ signal }) => ctApi.request(projectId, id, signal),
    ...ctOptions,
    refetchInterval: ({ state: { data, error } }) =>
      canPoll(error) && data?.status === "pending" ? interval : false,
  });
}

export function useMaintenanceRuns(
  projectId: string,
  page: number,
  episodeKey?: string,
  replayActive?: boolean,
) {
  return useQuery({
    queryKey: ctQueryKeys.runs(projectId, page, episodeKey),
    queryFn: ({ signal }) => ctApi.runs(projectId, page, signal, episodeKey),
    ...ctOptions,
    refetchInterval: ({ state }) =>
      canPoll(state.error) &&
      (replayActive ||
        (replayActive === false && state.data?.results.some(activeRun)))
        ? interval
        : listPoll(state.data, state.error, page, activeRun),
  });
}

export function useMaintenanceRun(projectId: string, id: string) {
  return useQuery({
    queryKey: ctQueryKeys.run(projectId, id),
    queryFn: ({ signal }) => ctApi.run(projectId, id, signal),
    ...ctOptions,
    refetchInterval: ({ state: { data, error } }) =>
      canPoll(error) && data && activeRun(data) ? interval : false,
  });
}

export function useRunTrainingJob(id: string | null) {
  return useTrainingJob(id);
}

export function usePreviousDeployment(id: string | null) {
  return useQuery({
    ...deploymentDetailOptions(id ?? ""),
    enabled: Boolean(id),
  });
}

import { useQuery } from "@tanstack/react-query";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { ctWorkspaceApi } from "@/features/ct/api/ctWorkspaceApi";
import { automationApi } from "@/features/ct/api/automationApi";
import { replayApi } from "@/features/ct/api/replayApi";

export function useCtConfigurationAccess(projectId: string) {
  return useQuery({
    queryKey: ctQueryKeys.configurationAccess(projectId),
    queryFn: ({ signal }) => ctWorkspaceApi.access(projectId, signal),
    enabled: !!projectId,
    retry: false,
  });
}

export function useDatasetSnapshots(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: ctQueryKeys.datasets(projectId),
    queryFn: ({ signal }) => ctWorkspaceApi.datasets(projectId, signal),
    enabled,
    refetchInterval: ({ state }) =>
      state.data?.some(
        ({ state, expires_at }) =>
          state === "deleting" || (state === "validating" && !expires_at),
      )
        ? 2000
        : false,
  });
}

export function useRevisions(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: ctQueryKeys.revisions(projectId),
    queryFn: ({ signal }) => ctWorkspaceApi.revisions(projectId, signal),
    enabled,
  });
}

export function useRecipes(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: ctQueryKeys.recipes(projectId),
    queryFn: ({ signal }) => automationApi.recipes(projectId, signal),
    enabled,
    retry: false,
  });
}

export function useReplaySessions(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: ctQueryKeys.replaySessions(projectId),
    queryFn: ({ signal }) => replayApi.sessions(projectId, signal),
    enabled,
    retry: false,
  });
}

export function useReplayScenarios(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: ctQueryKeys.replayScenarios(projectId),
    queryFn: ({ signal }) => replayApi.scenarios(projectId, signal),
    enabled,
    retry: false,
  });
}

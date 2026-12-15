import { useQuery } from "@tanstack/react-query";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { selfServiceApi } from "./api";
import { automationApi } from "./automationApi";

export function useSelfService(projectId: string) {
  return useQuery({
    queryKey: ctQueryKeys.configurationAccess(projectId),
    queryFn: ({ signal }) => selfServiceApi.access(projectId, signal),
    enabled: !!projectId,
    retry: false,
  });
}

export function useDatasetSnapshots(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: ctQueryKeys.datasets(projectId),
    queryFn: ({ signal }) => selfServiceApi.datasets(projectId, signal),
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
    queryFn: ({ signal }) => selfServiceApi.revisions(projectId, signal),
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

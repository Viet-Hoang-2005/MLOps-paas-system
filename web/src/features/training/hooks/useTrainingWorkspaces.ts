import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  createTrainingWorkspace,
  deleteTrainingWorkspace,
} from "@/features/training/api/workspaceApi";
import type { TrainingWorkspace } from "@/features/training/workspaceTypes";
import { trainingQueryKeys } from "@/features/training/queryKeys";
import { useQuery } from "@tanstack/react-query";
import { listTrainingWorkspaces } from "@/features/training/api/workspaceApi";
export function useTrainingWorkspaces(project: string) {
  const query = useQuery({
    queryKey: trainingQueryKeys.workspaceList(project),
    queryFn: () =>
      listTrainingWorkspaces(project === "all" ? undefined : project),
    refetchInterval: 4000,
  });
  return query;
}

export function useTrainingWorkspaceActions(
  onCreate: (workspace: TrainingWorkspace) => void,
  onError: (error: Error) => void,
) {
  const client = useQueryClient();
  const refresh = () =>
    client.invalidateQueries({ queryKey: trainingQueryKeys.workspaces() });
  const create = useMutation({
    mutationFn: createTrainingWorkspace,
    retry: false,
    onSuccess: (workspace) => {
      void refresh();
      onCreate(workspace);
    },
    onError,
  });
  const clear = (id: string) =>
    client.removeQueries({ queryKey: trainingQueryKeys.workspace(id) });
  return { create, remove: deleteTrainingWorkspace, refresh, clear };
}

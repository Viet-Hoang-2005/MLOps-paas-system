import { useMutation, useQueryClient } from "@tanstack/react-query";
import { deploymentQueryKeys } from "@/features/deployments/queryKeys";
import { renameTrainingJob } from "@/features/training/api/trainingApi";
import { renameTrainingWorkspace } from "@/features/training/api/workspaceApi";
import { trainingQueryKeys } from "@/features/training/queryKeys";

export function useRenameTrainingWorkspace() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      displayName,
    }: {
      id: string;
      displayName: string | null;
    }) => renameTrainingWorkspace(id, displayName),
    onSuccess: (updated) => {
      client.setQueryData(trainingQueryKeys.workspace(updated.id), updated);
      void client.invalidateQueries({ queryKey: trainingQueryKeys.workspaces() });
      void client.invalidateQueries({ queryKey: trainingQueryKeys.jobs() });
      void client.invalidateQueries({ queryKey: deploymentQueryKeys.jobs() });
    },
  });
}

export function useRenameTrainingJob() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      displayName,
    }: {
      id: string;
      displayName: string | null;
    }) => renameTrainingJob(id, displayName),
    onSuccess: (updated) => {
      client.setQueryData(trainingQueryKeys.job(updated.id), updated);
      client.setQueryData(
        trainingQueryKeys.workspaceJob(updated.workspace_id, updated.id),
        updated,
      );
      void client.invalidateQueries({ queryKey: trainingQueryKeys.jobs() });
      void client.invalidateQueries({
        queryKey: trainingQueryKeys.workspaceJobs(updated.workspace_id),
      });
      void client.invalidateQueries({ queryKey: deploymentQueryKeys.jobs() });
    },
  });
}

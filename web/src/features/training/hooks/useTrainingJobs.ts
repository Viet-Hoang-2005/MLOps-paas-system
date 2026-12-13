import { useQueryClient } from "@tanstack/react-query";
import { deploymentQueryKeys } from "@/features/deployments/queryKeys";
import { deleteTrainingJob } from "@/features/training/api/trainingApi";
import { invalidateWorkspaceJobs } from "@/features/training/cache";
import { trainingQueryKeys } from "@/features/training/queryKeys";
import { useQuery } from "@tanstack/react-query";
import { listWorkspaceJobs } from "@/features/training/api/workspaceApi";
export function useTrainingJobs(workspaceId: string) {
  const query = useQuery({
    queryKey: trainingQueryKeys.workspaceJobs(workspaceId),
    queryFn: () => listWorkspaceJobs(workspaceId),
    refetchInterval: 4000,
  });
  return query;
}

export function useTrainingJobDeletion(workspaceId: string) {
  const client = useQueryClient();
  return {
    remove: deleteTrainingJob,
    clear: (id: string) => {
      client.removeQueries({ queryKey: trainingQueryKeys.job(id) });
      client.removeQueries({
        queryKey: trainingQueryKeys.workspaceJob(workspaceId, id),
      });
    },
    refresh: () =>
      Promise.all([
        invalidateWorkspaceJobs(client, workspaceId),
        client.invalidateQueries({
          queryKey: trainingQueryKeys.workspace(workspaceId),
          exact: true,
        }),
        client.invalidateQueries({ queryKey: deploymentQueryKeys.jobs() }),
      ]),
  };
}

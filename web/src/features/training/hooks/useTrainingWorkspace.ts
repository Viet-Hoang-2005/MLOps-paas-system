import { invalidateWorkspaceJobs } from "@/features/training/cache";
import { cancelTrainingJob } from "@/features/training/api/trainingApi";
import {
  getTrainingWorkspace,
  runTrainingWorkspace,
  updateTrainingWorkspace,
} from "@/features/training/api/workspaceApi";
import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { trainingQueryKeys } from "@/features/training/queryKeys";

export function useTrainingWorkspace(workspaceId: string) {
  const workspaceQuery = useQuery({
    queryKey: trainingQueryKeys.workspace(workspaceId),
    queryFn: () => getTrainingWorkspace(workspaceId),
    refetchInterval: (query) =>
      query.state.data && query.state.data.status !== "ready" ? 3000 : false,
  });
  const queryClient = useQueryClient();
  const refresh = useCallback(async () => {
    const data = await getTrainingWorkspace(workspaceId);
    queryClient.setQueryData(trainingQueryKeys.workspace(workspaceId), data);
    return data;
  }, [queryClient, workspaceId]);
  const update = useCallback(
    (
      revision: number,
      settings: Parameters<typeof updateTrainingWorkspace>[2],
    ) => updateTrainingWorkspace(workspaceId, revision, settings),
    [workspaceId],
  );
  const invalidateJobs = () =>
    invalidateWorkspaceJobs(queryClient, workspaceId);
  async function run(revision: number, key: string) {
    const job = await runTrainingWorkspace(workspaceId, revision, key);
    queryClient.setQueryData(
      trainingQueryKeys.workspaceJob(workspaceId, job.id),
      job,
    );
    return job;
  }
  async function cancel(jobId: string) {
    await cancelTrainingJob(jobId);
    void invalidateJobs();
    void queryClient.invalidateQueries({
      queryKey: trainingQueryKeys.workspaceJob(workspaceId, jobId),
    });
    await refresh();
  }
  return { workspaceQuery, refresh, update, run, cancel, invalidateJobs };
}

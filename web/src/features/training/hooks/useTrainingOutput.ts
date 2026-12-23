import { useQueryClient } from "@tanstack/react-query";
import { deploymentQueryKeys } from "@/features/deployments/queryKeys";
import { invalidateWorkspaceJobs } from "@/features/training/cache";
import {
  patchModelOutput,
  deleteTrainingOutputs,
} from "@/features/training/api/trainingOutputApi";
import { trainingQueryKeys } from "@/features/training/queryKeys";
import { getModelOutputSummary } from "@/features/training/api/trainingOutputApi";
import { useQuery } from "@tanstack/react-query";
export function useTrainingOutput(jobId: string) {
  const outputQuery = useQuery({
    queryKey: trainingQueryKeys.modelOutput(jobId),
    queryFn: () => getModelOutputSummary(jobId),
    enabled: Boolean(jobId),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  return outputQuery;
}

export function useTrainingOutputActions() {
  const client = useQueryClient();

  async function patch(
    jobId: string,
    payload: Parameters<typeof patchModelOutput>[1],
  ) {
    const output = await patchModelOutput(jobId, payload);
    client.setQueryData(trainingQueryKeys.modelOutput(jobId), output);
    void client.invalidateQueries({ queryKey: deploymentQueryKeys.jobs() });
    return output;
  }

  async function remove(workspaceId: string, jobId: string) {
    await deleteTrainingOutputs(jobId);
    void client.invalidateQueries({ queryKey: trainingQueryKeys.job(jobId) });
    void client.invalidateQueries({ queryKey: deploymentQueryKeys.jobs() });
    void invalidateWorkspaceJobs(client, workspaceId);
  }

  return { patch, remove };
}

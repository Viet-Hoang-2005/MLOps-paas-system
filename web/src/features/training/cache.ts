import type { QueryClient } from "@tanstack/react-query";
import { deploymentQueryKeys } from "@/features/deployments/queryKeys";
import { invalidateProject } from "@/features/projects/cache";
import { trainingQueryKeys } from "./queryKeys";
import type { TrainingJob } from "./types";

export function invalidateWorkspaceJobs(
  client: QueryClient,
  workspaceId: string,
) {
  return Promise.all([
    client.invalidateQueries({
      queryKey: trainingQueryKeys.workspaceJobs(workspaceId),
    }),
    client.invalidateQueries({
      queryKey: trainingQueryKeys.assignmentJobs(workspaceId),
    }),
    client.invalidateQueries({ queryKey: trainingQueryKeys.workspaces() }),
    client.invalidateQueries({ queryKey: trainingQueryKeys.usage() }),
  ]);
}

export async function cacheAssignment(
  client: QueryClient,
  job: TrainingJob,
  projectId: string,
) {
  const workspaceJob = trainingQueryKeys.workspaceJob(job.workspace_id, job.id);
  const detail = trainingQueryKeys.job(job.id);
  await Promise.all([
    client.cancelQueries({ queryKey: workspaceJob }),
    client.cancelQueries({ queryKey: detail, exact: true }),
  ]);
  client.setQueryData(workspaceJob, job);
  client.setQueryData(detail, job);
  await Promise.all([
    invalidateProject(client, projectId),
    invalidateWorkspaceJobs(client, job.workspace_id),
    client.invalidateQueries({
      queryKey: trainingQueryKeys.modelOutput(job.id),
    }),
    client.invalidateQueries({ queryKey: deploymentQueryKeys.jobs() }),
  ]);
}

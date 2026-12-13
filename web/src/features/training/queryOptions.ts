import { queryOptions } from "@tanstack/react-query";
import { getRunInput, getTrainingJob } from "./api/trainingApi";
import { getWorkspaceJob } from "./api/workspaceApi";
import { trainingQueryKeys } from "./queryKeys";

export const trainingJobOptions = (id: string) =>
  queryOptions({
    queryKey: trainingQueryKeys.job(id),
    queryFn: () => getTrainingJob(id),
  });
export const workspaceJobOptions = (workspaceId: string, jobId: string) =>
  queryOptions({
    queryKey: trainingQueryKeys.workspaceJob(workspaceId, jobId),
    queryFn: () => getWorkspaceJob(workspaceId, jobId),
  });
export const trainingInputOptions = (id: string) =>
  queryOptions({
    queryKey: trainingQueryKeys.input(id),
    queryFn: () => getRunInput(id),
  });

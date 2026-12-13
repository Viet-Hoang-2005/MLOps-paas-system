import {
  trainingJobOptions,
  workspaceJobOptions,
} from "@/features/training/queryOptions";
import type { TrainingJob } from "@/features/training/types";

import { useQuery } from "@tanstack/react-query";

export const isActiveTrainingJob = (job: TrainingJob) =>
  ["pending", "queued", "running", "uploading", "cancelling"].includes(
    job.status,
  );

export function useWorkspaceJob(
  workspaceId: string,
  jobId: string,
  poll = false,
) {
  const jobQuery = useQuery({
    ...workspaceJobOptions(workspaceId, jobId),
    enabled: !poll || Boolean(jobId),
    refetchInterval: (query) =>
      poll && query.state.data && isActiveTrainingJob(query.state.data)
        ? 3000
        : false,
  });
  return jobQuery;
}

export const useTrainingJob = (id?: string | null) =>
  useQuery({
    ...trainingJobOptions(id ?? ""),
    enabled: Boolean(id),
  });

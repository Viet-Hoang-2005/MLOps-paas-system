import {
  getTrainingJobEvents,
  listTrainingJobs,
} from "@/features/training/api/trainingApi";
import { trainingQueryKeys } from "@/features/training/queryKeys";
import { useQuery } from "@tanstack/react-query";

export function useTrainingJobsList(enabled = true) {
  return useQuery({
    queryKey: trainingQueryKeys.jobs(),
    queryFn: listTrainingJobs,
    enabled,
    staleTime: 10_000,
  });
}

export function useTrainingJobEvents(jobId: string, isActive: boolean) {
  return useQuery({
    queryKey: trainingQueryKeys.events(jobId),
    queryFn: () => getTrainingJobEvents(jobId),
    enabled: Boolean(jobId),
    refetchInterval: isActive ? 5000 : false,
  });
}

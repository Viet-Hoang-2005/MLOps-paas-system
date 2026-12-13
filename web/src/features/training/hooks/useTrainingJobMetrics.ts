import { useQuery } from "@tanstack/react-query";
import { getTrainingJobMetrics } from "@/features/training/api/trainingApi";
import { trainingQueryKeys } from "@/features/training/queryKeys";
import type { TrainingJob } from "@/features/training/types";
export function useTrainingJobMetrics(
  jobId: string,
  hasActiveRun: boolean,
  backend?: TrainingJob["backend"],
) {
  const metricsQuery = useQuery({
    queryKey: trainingQueryKeys.metrics(jobId),
    queryFn: () => getTrainingJobMetrics(jobId),
    enabled: Boolean(jobId) && hasActiveRun,
    refetchInterval: hasActiveRun
      ? backend === "docker"
        ? 5000
        : 10000
      : false,
  });
  return metricsQuery;
}

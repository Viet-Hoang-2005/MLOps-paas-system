import { useQuery } from "@tanstack/react-query";
import {
  getTrainingRuntimeCapabilities,
  getTrainingUsage,
} from "@/features/training/api/trainingApi";
import { trainingQueryKeys } from "@/features/training/queryKeys";
export function useTrainingRuntime() {
  const capsQuery = useQuery({
    queryKey: trainingQueryKeys.capabilities(),
    queryFn: () => getTrainingRuntimeCapabilities(),
  });
  const usageQuery = useQuery({
    queryKey: trainingQueryKeys.usage(),
    queryFn: getTrainingUsage,
    refetchInterval: 15000,
  });
  return { capsQuery, usageQuery };
}

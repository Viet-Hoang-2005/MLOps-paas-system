import { trainingInputOptions } from "@/features/training/queryOptions";
import { useQuery } from "@tanstack/react-query";

export function useTrainingInput(
  jobId: string,
  enabled = true,
  staleTime?: number,
) {
  const snapshotQuery = useQuery({
    ...trainingInputOptions(jobId),
    enabled,
    staleTime,
  });
  return snapshotQuery;
}

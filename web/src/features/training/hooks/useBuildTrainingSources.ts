import { useQuery } from "@tanstack/react-query";
import { deploymentQueryKeys } from "@/features/deployments/queryKeys";
import { listTrainingJobs } from "@/features/training/api/trainingApi";
export const useBuildTrainingSources = () =>
  useQuery({
    queryKey: deploymentQueryKeys.jobs(),
    queryFn: listTrainingJobs,
    // The output_revision in this list must match the server's when a build starts, and it
    // changes whenever outputs are edited elsewhere; never trust a cached copy on entry.
    refetchOnMount: "always",
  });

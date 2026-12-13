import { listAllWorkspaceJobs } from "@/features/training/api/workspaceApi";
import { useQuery } from "@tanstack/react-query";
import { trainingQueryKeys } from "@/features/training/queryKeys";
export function useTrainingAssignmentJobs(workspaceId: string) {
  const jobsQuery = useQuery({
    queryKey: trainingQueryKeys.assignmentJobs(workspaceId),
    queryFn: () => listAllWorkspaceJobs(workspaceId),
    enabled: Boolean(workspaceId),
  });
  return jobsQuery;
}

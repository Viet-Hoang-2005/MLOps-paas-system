import { deleteDeployment } from "@/features/deployments/api/deploymentApi";
import { deploymentQueryKeys } from "@/features/deployments/queryKeys";
import { invalidateProject } from "@/features/projects/cache";
import { useMutation, useQueryClient } from "@tanstack/react-query";

export function useDeleteDeployment(projectId: string) {
  const client = useQueryClient();

  return useMutation({
    mutationFn: (deploymentId: string) => deleteDeployment(deploymentId),
    onSuccess: async (_data, deploymentId) => {
      client.removeQueries({
        queryKey: deploymentQueryKeys.deployment(deploymentId),
      });
      await Promise.all([
        client.invalidateQueries({
          queryKey: deploymentQueryKeys.deployments(),
        }),
        client.invalidateQueries({
          queryKey: deploymentQueryKeys.history(projectId),
        }),
        invalidateProject(client, projectId),
      ]);
    },
  });
}

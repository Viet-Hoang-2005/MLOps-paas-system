import { deploymentQueryKeys } from "@/features/deployments/queryKeys";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  deleteBuildById,
  rebuildById,
} from "@/features/deployments/api/deployApi";

export function useBuildActions(projectId?: string) {
  const client = useQueryClient();
  const invalidate = async (id: string) => {
    await Promise.all([
      client.invalidateQueries({
        queryKey: deploymentQueryKeys.history(projectId ?? ""),
      }),
      client.invalidateQueries({ queryKey: deploymentQueryKeys.build(id) }),
    ]);
  };
  const rebuild = useMutation({
    mutationFn: rebuildById,
    onSuccess: async (build) => {
      client.setQueryData(deploymentQueryKeys.build(build.id), build);
      await invalidate(build.id);
    },
  });
  const remove = useMutation({
    mutationFn: deleteBuildById,
    onSuccess: async (build) => {
      client.setQueryData(deploymentQueryKeys.build(build.id), build);
      await invalidate(build.id);
    },
  });
  return { rebuild, remove };
}

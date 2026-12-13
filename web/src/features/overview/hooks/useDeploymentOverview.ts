import { useQuery } from "@tanstack/react-query";
import {
  buildHistoryOptions,
  deploymentListOptions,
} from "@/features/deployments/queryOptions";

export function useDeploymentOverview(projectId: string) {
  const buildHistory = useQuery({
    ...buildHistoryOptions(projectId),
    enabled: Boolean(projectId),
    staleTime: 10000,
  });

  const deployments = useQuery({
    ...deploymentListOptions(),
    staleTime: 10000,
  });

  const latestBuild = buildHistory.data?.[0];
  const projectBuildIds = new Set(buildHistory.data?.map((build) => build.id));
  const latestDeployment =
    deployments.data?.find((d) => d.build_id === latestBuild?.id) ??
    deployments.data?.find((d) => projectBuildIds.has(d.build_id));

  return { latestBuild, latestDeployment };
}

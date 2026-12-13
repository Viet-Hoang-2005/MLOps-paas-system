import { queryOptions } from "@tanstack/react-query";
import { getBuild, listProjectBuilds } from "./api/buildApi";
import { getDeployment, listDeployments } from "./api/deploymentApi";
import { deploymentQueryKeys } from "./queryKeys";

export const buildDetailOptions = (id: string) =>
  queryOptions({
    queryKey: deploymentQueryKeys.build(id),
    queryFn: () => getBuild(id),
  });
export const buildHistoryOptions = (id: string) =>
  queryOptions({
    queryKey: deploymentQueryKeys.history(id),
    queryFn: () => listProjectBuilds(id),
  });
export const deploymentDetailOptions = (id: string) =>
  queryOptions({
    queryKey: deploymentQueryKeys.deployment(id),
    queryFn: () => getDeployment(id),
  });
export const deploymentListOptions = () =>
  queryOptions({
    queryKey: deploymentQueryKeys.deployments(),
    queryFn: listDeployments,
  });

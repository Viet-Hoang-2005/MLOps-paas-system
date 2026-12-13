import { useQuery } from "@tanstack/react-query";
import {
  deploymentDetailOptions,
  deploymentListOptions,
} from "@/features/deployments/queryOptions";
export const useDeployment = (id: string | null) =>
  useQuery({
    ...deploymentDetailOptions(id ?? ""),
    enabled: Boolean(id),
    refetchInterval: 2000,
  });
export const useDeployments = () =>
  useQuery({
    ...deploymentListOptions(),
    refetchInterval: 5000,
  });

import { useQuery } from "@tanstack/react-query";

import {
  buildDetailOptions,
  buildHistoryOptions,
} from "@/features/deployments/queryOptions";

export const useBuild = (id: string | null) =>
  useQuery({
    ...buildDetailOptions(id ?? ""),
    enabled: Boolean(id),
    refetchInterval: 2000,
  });
export const useBuildHistory = (id?: string) =>
  useQuery({
    ...buildHistoryOptions(id ?? ""),
    enabled: Boolean(id),
    refetchInterval: 5000,
  });

import {
  getAccountUsage,
  type AccountUsageResource,
  type AccountUsageSummary,
} from "@/features/settings/api/profileApi";
import { settingsQueryKeys } from "@/features/settings/queryKeys";
import { useQuery } from "@tanstack/react-query";

export type { AccountUsageResource, AccountUsageSummary };

export function useAccountUsage(enabled: boolean) {
  return useQuery({
    queryKey: settingsQueryKeys.usage(),
    queryFn: ({ signal }) => getAccountUsage(signal),
    enabled,
    retry: false,
  });
}

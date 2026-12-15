import { isAxiosError } from "axios";
import { useQuery } from "@tanstack/react-query";
import { getProfile } from "@/features/settings/api/profileApi";
import { settingsQueryKeys } from "@/features/settings/queryKeys";

export function useSelfService() {
  const tenant = import.meta.env.DEV && import.meta.env.VITE_CT_FIXTURE_TENANT;
  const query = useQuery({
    queryKey: settingsQueryKeys.profile(),
    queryFn: getProfile,
    enabled: Boolean(tenant),
  });
  return {
    query,
    tenant,
    denied: isAxiosError(query.error) && query.error.response?.status === 403,
    enabled: Boolean(
      tenant && query.isSuccess && query.data.tenant_id === tenant,
    ),
  };
}

import { useQuery } from "@tanstack/react-query";
import { projectDetailOptions } from "@/features/projects/queryOptions";
export const useModelProject = (id?: string) =>
  useQuery({
    ...projectDetailOptions(id ?? ""),
    enabled: Boolean(id),
    refetchInterval: (query) =>
      query.state.data?.active_endpoint?.deployment_status === "succeeded"
        ? 5000
        : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
  });

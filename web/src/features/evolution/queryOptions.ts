import { queryOptions } from "@tanstack/react-query";
import { getProjectVersions } from "@/features/evolution/api/evolutionApi";
import { getVersionDetail } from "@/features/evolution/api/evolutionApi";
import { evolutionQueryKeys } from "./queryKeys";

export const projectVersionsOptions = (id: string) =>
  queryOptions({
    queryKey: evolutionQueryKeys.versions(id),
    queryFn: () => getProjectVersions(id),
  });

export const versionDetailOptions = (id: string) =>
  queryOptions({
    queryKey: evolutionQueryKeys.snapshot(id),
    queryFn: ({ signal }) => getVersionDetail(id, signal),
  });

import { queryOptions } from "@tanstack/react-query";
import { getProjectVersions } from "@/features/versions/api/versionApi";
import { getVersionDetail } from "@/features/versions/api/versionApi";
import { versionQueryKeys } from "./queryKeys";

export const projectVersionsOptions = (id: string) =>
  queryOptions({
    queryKey: versionQueryKeys.versions(id),
    queryFn: () => getProjectVersions(id),
  });

export const versionDetailOptions = (id: string) =>
  queryOptions({
    queryKey: versionQueryKeys.snapshot(id),
    queryFn: ({ signal }) => getVersionDetail(id, signal),
  });

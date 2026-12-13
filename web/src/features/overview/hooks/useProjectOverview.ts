import { versionDetailOptions } from "@/features/evolution/queryOptions";
import { projectDetailOptions } from "@/features/projects/queryOptions";
import { projectQueryKeys } from "@/features/projects/queryKeys";
import { useQuery } from "@tanstack/react-query";
import {
  getRunningSource,
  getRunningAttributes,
  getPreviewAttributes,
} from "@/shared/api/catalogApi";
import { downloadText } from "@/shared/api/files";
import { readCsvPreview } from "@/shared/api/csvPreview";

export const useProjectOverview = (id?: string) =>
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

export const useSnapshotText = (
  projectId: string,
  url?: string,
  snapshotId?: string,
  csvSize?: number | null,
) =>
  useQuery({
    queryKey: projectQueryKeys.asset(
      projectId,
      snapshotId ?? url ?? "",
      csvSize === undefined ? "text" : "csv",
    ),
    queryFn: ({ signal }) =>
      csvSize === undefined
        ? downloadText(url!, signal)
        : readCsvPreview(url!, csvSize ?? undefined, signal),
    enabled: Boolean(url),
    staleTime: 60000,
  });

export const useRunningVersion = (id?: string) =>
  useQuery({
    ...versionDetailOptions(id ?? ""),
    enabled: Boolean(id),
  });

export const useRunningSource = (projectId?: string, versionId?: string) =>
  useQuery({
    queryKey: projectQueryKeys.source(projectId ?? "", versionId ?? ""),
    queryFn: () => getRunningSource(projectId!, versionId),
    enabled: Boolean(projectId && versionId),
  });

export const useRunningAttributes = (
  projectId?: string,
  versionId?: string,
  isPreview = false,
) =>
  useQuery({
    queryKey: isPreview
      ? projectQueryKeys.previewAttributes(projectId ?? "")
      : projectQueryKeys.runningAttributes(projectId ?? "", versionId ?? ""),
    queryFn: () =>
      isPreview
        ? getPreviewAttributes(projectId!)
        : getRunningAttributes(projectId!, versionId),
    enabled: Boolean(projectId),
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });

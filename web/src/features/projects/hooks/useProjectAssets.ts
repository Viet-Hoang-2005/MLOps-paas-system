import { projectQueryKeys } from "@/features/projects/queryKeys";
import { useQuery } from "@tanstack/react-query";
import {
  getRunningSource,
  getRunningAttributes,
  getPreviewAttributes,
} from "@/features/projects/api/projectAssetsApi";
import { downloadText } from "@/shared/api/files";
import { readCsvPreview } from "@/shared/api/csvPreview";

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

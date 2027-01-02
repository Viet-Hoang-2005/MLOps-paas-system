import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ctWorkspaceApi } from "@/features/ct/api/ctWorkspaceApi";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import {
  CSV_PREVIEW_BYTES,
  completeCsvPreview,
  readCsvPreview,
} from "@/shared/api/csvPreview";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Stack } from "@/shared/components/layout/Stack";
import { Title } from "@/shared/components/layout/Title";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Search } from "@/shared/components/ui/Search";
import { DataViewer } from "@/shared/components/viewers/DataViewer";
import { defaultDisplayName } from "@/shared/lib/resourceName";
import { DatasetSnapshotCard } from "./DatasetSnapshotCard";
import {
  DatasetUploadDialog,
  type DatasetPreviewSource,
} from "./DatasetUploadDialog";
import type { DatasetView } from "@/features/ct/workspaceTypes";
import { Upload, DatabaseBackup, SearchX } from "lucide-react";

export function Datasets({
  projectId,
  snapshots,
}: {
  projectId: string;
  snapshots: DatasetView[];
}) {
  const { t } = useCtFormatters();
  const [open, setOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [previewSource, setPreviewSource] =
    useState<DatasetPreviewSource | null>(null);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string | null>(
    null,
  );

  const filteredSnapshots = searchTerm.trim()
    ? snapshots.filter((item) => {
        const q = searchTerm.trim().toLowerCase();
        const name = item.display_name || defaultDisplayName("dataset", item.id);
        return (
          name.toLowerCase().includes(q) ||
          item.file_name.toLowerCase().includes(q) ||
          item.id.toLowerCase().includes(q)
        );
      })
    : snapshots;

  const firstReadySnapshot = snapshots.find((item) => item.state === "ready");
  const activeSnapshot = previewSource
    ? null
    : (snapshots.find(
        (item) => item.id === selectedSnapshotId && item.state === "ready",
      ) ??
      firstReadySnapshot ??
      null);

  const snapshotDetail = useQuery({
    queryKey: ctQueryKeys.datasetDetail(projectId, activeSnapshot?.id ?? ""),
    queryFn: ({ signal }) =>
      ctWorkspaceApi.datasetDetail(projectId, activeSnapshot!.id, signal),
    enabled: Boolean(activeSnapshot),
    staleTime: 60000,
    retry: false,
  });

  const snapshotCsvPreview = useQuery({
    queryKey: ctQueryKeys.datasetArtifactPreview(
      projectId,
      activeSnapshot?.id ?? "",
      snapshotDetail.data?.sha256 ?? activeSnapshot?.sha256 ?? "",
    ),
    queryFn: ({ signal }) =>
      readCsvPreview(
        snapshotDetail.data!.download_url!,
        snapshotDetail.data?.size_bytes ?? activeSnapshot?.size_bytes,
        signal,
      ),
    enabled: Boolean(activeSnapshot && snapshotDetail.data?.download_url),
    staleTime: 60000,
    retry: false,
  });

  const localPreview = useQuery({
    queryKey: ctQueryKeys.datasetLocalPreview(
      projectId,
      previewSource?.mode === "upload" ? previewSource.key : "",
    ),
    queryFn: async () => {
      if (previewSource?.mode !== "upload") return "";
      if (previewSource.file.size <= CSV_PREVIEW_BYTES)
        return previewSource.file.text();
      return completeCsvPreview(
        await previewSource.file.slice(0, CSV_PREVIEW_BYTES).text(),
      );
    },
    enabled: previewSource?.mode === "upload",
    staleTime: Infinity,
  });

  const artifactPreview = useQuery({
    queryKey: ctQueryKeys.datasetArtifactPreview(
      projectId,
      previewSource?.mode === "artifact" ? previewSource.artifact.id : "",
      previewSource?.mode === "artifact" ? previewSource.artifact.checksum : "",
    ),
    queryFn: ({ signal }) => {
      if (previewSource?.mode !== "artifact" || !previewSource.artifact.download_url)
        return Promise.resolve("");
      return readCsvPreview(
        previewSource.artifact.download_url,
        previewSource.artifact.size_bytes,
        signal,
      );
    },
    enabled:
      previewSource?.mode === "artifact" &&
      Boolean(previewSource.artifact.download_url),
    staleTime: 60000,
    retry: false,
  });

  const activePreview = previewSource
    ? previewSource.mode === "artifact"
      ? artifactPreview
      : localPreview
    : snapshotCsvPreview;
  const activeTitle = previewSource
    ? previewSource.title
    : (activeSnapshot?.display_name || activeSnapshot?.title || "");
  const activeKey = previewSource
    ? previewSource.mode === "artifact"
      ? previewSource.artifact.id
      : previewSource.key
    : activeSnapshot?.id ?? "";
  const showViewer = Boolean(previewSource || activeSnapshot);
  const viewerLoading = previewSource
    ? activePreview.isPending
    : snapshotDetail.isPending ||
      (Boolean(snapshotDetail.data?.download_url) &&
        snapshotCsvPreview.isPending);
  const viewerError = previewSource
    ? activePreview.error
    : snapshotDetail.error ?? snapshotCsvPreview.error;
  const hasViewerError = previewSource
    ? activePreview.isError
    : snapshotDetail.isError || snapshotCsvPreview.isError;
  const missingArtifactUrl =
    (previewSource?.mode === "artifact" &&
      !previewSource.artifact.download_url) ||
    (!previewSource &&
      Boolean(snapshotDetail.data) &&
      !snapshotDetail.data?.download_url);

  return (
    <Stack gap="group" className="min-w-0 flex-1">
      <Title
        title={t("self.snapshots")}
        description={t("self.snapshotsDescription")}
        action={
          <Button size="md" icon={<Upload className="h-4 w-4" />} onClick={() => setOpen(true)}>{t("self.upload")}</Button>
        }
      />
      {open && (
        <DatasetUploadDialog
          projectId={projectId}
          onClose={() => setOpen(false)}
          onPreviewChange={setPreviewSource}
        />
      )}
      {!snapshots.length ? (
        <Placeholder
          className="flex-1"
          icon={<DatabaseBackup className="size-6" />}
          title={t("self.empty")}
          action={
            <Button icon={<Upload className="h-4 w-4" />} onClick={() => setOpen(true)}>
              {t("self.upload")}
            </Button>
          }
        />
      ) : (
        <Stack gap="group" className="flex-1">
          <Search
            wrapperClassName="w-full sm:w-82"
            aria-label={t("fields.searchPlaceholder")}
            placeholder={t("fields.searchPlaceholder")}
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            onClear={() => setSearchTerm("")}
          />
          {filteredSnapshots.length === 0 ? (
            <Placeholder
              className="flex-1"
              icon={<SearchX className="size-6" />}
              title={t("fields.noMatchesTitle")}
              description={t("fields.noMatchesDescription", {
                query: searchTerm.trim(),
              })}
              action={
                <Button variant="secondary" onClick={() => setSearchTerm("")}>
                  {t("fields.clearSearch")}
                </Button>
              }
            />
          ) : (
          <Card padding="none">
            <ul className="divide-y divide-border">
              {filteredSnapshots.map((snapshot) => {
                const isActive =
                  !previewSource && activeSnapshot?.id === snapshot.id;
                return (
                  <DatasetSnapshotCard
                    key={snapshot.id}
                    projectId={projectId}
                    snapshot={snapshot}
                    isPreviewActive={isActive}
                    onPreview={() => {
                      if (isActive) {
                        void snapshotDetail.refetch();
                        if (snapshotDetail.data?.download_url) {
                          void snapshotCsvPreview.refetch();
                        }
                        return;
                      }
                      setPreviewSource(null);
                      setSelectedSnapshotId(snapshot.id);
                    }}
                  >
                    {isActive && showViewer && (
                      <div className="h-125 w-full overflow-hidden">
                        {missingArtifactUrl ? (
                          <Placeholder
                            variant="error"
                            className="h-full justify-center"
                            description={t("self.error")}
                          />
                        ) : hasViewerError ? (
                          <Placeholder
                            variant="error"
                            className="h-full justify-center"
                            description={getApiErrorMessage(
                              viewerError,
                              t("self.error"),
                            )}
                            onRetry={() => {
                              if (snapshotDetail.isError)
                                void snapshotDetail.refetch();
                              else void snapshotCsvPreview.refetch();
                            }}
                          />
                        ) : (
                          <DataViewer
                            key={activeKey}
                            title={activeTitle}
                            initialCsvText={activePreview.data ?? ""}
                            loading={viewerLoading}
                            readOnly
                          />
                        )}
                      </div>
                    )}
                  </DatasetSnapshotCard>
                );
              })}
            </ul>
          </Card>
          )}
        </Stack>
      )}
      {previewSource && showViewer && (
        <div className="h-125 w-full overflow-hidden">
          {missingArtifactUrl ? (
            <Placeholder
              variant="error"
              className="h-full justify-center"
              description={t("self.error")}
            />
          ) : hasViewerError ? (
            <Placeholder
              variant="error"
              className="h-full justify-center"
              description={getApiErrorMessage(viewerError, t("self.error"))}
              onRetry={() => void activePreview.refetch()}
            />
          ) : (
            <DataViewer
              key={activeKey}
              title={activeTitle}
              initialCsvText={activePreview.data ?? ""}
              loading={viewerLoading}
              readOnly
            />
          )}
        </div>
      )}
    </Stack>
  );
}

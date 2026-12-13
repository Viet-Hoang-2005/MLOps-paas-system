import {
  addSupplementalArtifacts,
  getVersionReferencePreview,
} from "@/features/evolution/api/evolutionApi";
import { evolutionQueryKeys } from "@/features/evolution/queryKeys";
import type { ModelVersion } from "@/features/projects/types";
import { versionReferenceDownloadPath } from "@/shared/api/catalogApi";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Badge } from "@/shared/components/Badge";
import { Button } from "@/shared/components/Button";
import { Card } from "@/shared/components/Card";
import { DataViewer } from "@/shared/components/DataViewer";
import { Loading } from "@/shared/components/Loading";
import { Placeholder } from "@/shared/components/Placeholder";
import { StagedFileDropzone } from "@/shared/components/StagedFileDropzone";
import { Title } from "@/shared/components/Title";
import { useOriginalDownload } from "@/shared/hooks/useOriginalDownload";
import { toast } from "@/shared/lib/toastStore";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileSpreadsheet, Lock } from "lucide-react";
import Papa from "papaparse";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { MAX_REFERENCE_DATA_BYTES } from "@/shared/api/s3Upload";

export interface DataEvolutionPageProps {
  projectId: string;
  version: ModelVersion;
}

export function DataEvolutionPage({
  projectId,
  version,
}: DataEvolutionPageProps) {
  const { t } = useTranslation("evolution");
  const { t: tCommon } = useTranslation("common");
  const queryClient = useQueryClient();
  const original = useOriginalDownload(tCommon("referenceData.downloadFailed"));

  const [stagedFile, setStagedFile] = useState<File | null>(null);

  const refArtifact = version.artifacts.find(
    (a) => a.kind === "reference_data",
  );
  const hasRefData = Boolean(refArtifact);

  const { data: refPreview, isLoading: loadingPreview } = useQuery({
    queryKey: evolutionQueryKeys.referencePreview(version.id),
    queryFn: () => getVersionReferencePreview(version.id),
    enabled: Boolean(hasRefData),
  });

  const csvContent = refPreview
    ? Papa.unparse({
        fields: refPreview.columns,
        data: refPreview.rows,
      })
    : "";
  const fileName = refArtifact?.name || "reference_data.csv";

  const originalDownload = (
    <Button
      size="sm"
      variant="secondary"
      loading={original.loading}
      icon={<Download className="h-4 w-4" />}
      onClick={() => void original.download(versionReferenceDownloadPath(version.id))}
    >
      {tCommon("referenceData.downloadOriginal")}
    </Button>
  );

  const handleFileChange = (file: File | null) => {
    if (!file) {
      setStagedFile(null);
      return;
    }
    if (file.size === 0) {
      toast.error(t("workspace.emptyFileError", "File is empty."));
      return;
    }
    if (file.size > MAX_REFERENCE_DATA_BYTES) {
      toast.error(tCommon("referenceData.sizeErrorRef"));
      return;
    }
    if (!file.name.toLowerCase().endsWith(".csv")) {
      toast.error(t("workspace.formatErrorRef"));
      return;
    }
    setStagedFile(file);
  };

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!stagedFile) return;
      return await addSupplementalArtifacts(version.id, {
        reference_data_file: stagedFile,
      });
    },
    onSuccess: (updated) => {
      setStagedFile(null);
      toast.success(t("workspace.supplementalSuccess"));
      queryClient.setQueryData(
        evolutionQueryKeys.snapshot(version.id),
        updated,
      );
      void queryClient.invalidateQueries({
        queryKey: evolutionQueryKeys.versions(projectId),
      });
      void queryClient.invalidateQueries({
        queryKey: evolutionQueryKeys.snapshot(version.id),
      });
      void queryClient.invalidateQueries({
        queryKey: evolutionQueryKeys.referencePreview(version.id),
      });
      void queryClient.invalidateQueries({
        queryKey: ["overview"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["catalog", "projects"],
      });
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, t("workspace.supplementalFailed")));
    },
  });

  if (hasRefData) {
    if (loadingPreview) {
      return (
        <Placeholder role="tabpanel" className="flex-1 min-h-105">
          <Loading
            size="lg"
            text={tCommon("referenceData.loadingData")}
          />
          {originalDownload}
        </Placeholder>
      );
    }

    return (
      <div className="space-y-4">
        <DataViewer
          initialCsvText={csvContent}
          readOnly={true}
          title={fileName}
          icon={<FileSpreadsheet className="h-5 w-5 text-color-primary" />}
          badge={
            <Badge variant="neutral">
              <Lock className="mr-1 inline h-3 w-3" />
              {t("workspace.immutableBadge")}
            </Badge>
          }
          actions={originalDownload}
        />
      </div>
    );
  }

  return (
    <Card
      as="section"
      padding="lg"
      className="flex h-full min-h-0 w-full flex-1 flex-col space-y-6"
    >
      <div className="shrink-0">
        <Title
          icon={<FileSpreadsheet className="h-5 w-5 text-color-primary" />}
          title={t("workspace.addReferenceData")}
          description={t("workspace.uploadRefHint")}
          badge={
            <Badge variant="neutral">
              {t("workspace.supplementalNotice", "One-time upload")}
            </Badge>
          }
        />
      </div>

      <StagedFileDropzone
        accept=".csv"
        title={t(
          "workspace.dragRefData",
          "Drag & drop CSV file (.csv) or browse",
        )}
        subtitle={t("workspace.maxRefSize", "Supported: .csv, max 100MB")}
        hint={t(
          "workspace.supplementalHint",
          "File will become immutable once registered.",
        )}
        stagedFile={stagedFile}
        onSelectFile={handleFileChange}
        onClearFile={() => setStagedFile(null)}
        onUpload={() => uploadMutation.mutate()}
        uploading={uploadMutation.isPending}
        clearLabel={t("actions.clear", { ns: "common" })}
        uploadLabel={t("workspace.upload")}
        className="min-h-0 w-full flex-1"
        dropzoneClassName="w-full flex-1 min-h-48"
      />
    </Card>
  );
}

export { DataEvolutionPage as EvolutionDataTab };

import {
  addSupplementalArtifacts,
  type SupplementalArtifactsPayload,
} from "@/features/evolution/api/evolutionApi";
import { evolutionQueryKeys } from "@/features/evolution/queryKeys";
import { overviewQueryKeys } from "@/features/overview/queryKeys";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Badge } from "@/shared/components/Badge";
import { Card } from "@/shared/components/Card";
import { StagedFileDropzone } from "@/shared/components/StagedFileDropzone";
import { Title } from "@/shared/components/Title";
import { toast } from "@/shared/lib/toastStore";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

export type SupplementalAttributeKind =
  | "label_mapping"
  | "input_schema"
  | "metrics"
  | "params"
  | "model_insights"
  | "feature_importance";

export interface AttributeDropzoneProps {
  title: string;
  hint: string;
  icon: ReactNode;
  kind: SupplementalAttributeKind;
  versionId: string;
  projectId: string;
  onSuccess?: () => void;
  className?: string;
}

export function AttributeDropzoneCard({
  title,
  hint,
  icon,
  kind,
  versionId,
  projectId,
  onSuccess,
  className = "",
}: AttributeDropzoneProps) {
  const { t } = useTranslation("evolution");
  const queryClient = useQueryClient();
  const [stagedFile, setStagedFile] = useState<File | null>(null);

  const handleFileChange = (file: File | null) => {
    if (!file) {
      setStagedFile(null);
      return;
    }
    if (file.size === 0) {
      toast.error(t("workspace.emptyFileError", "File is empty."));
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      toast.error(t("workspace.invalidSupplementalJson"));
      return;
    }
    if (!file.name.toLowerCase().endsWith(".json")) {
      toast.error(t("workspace.invalidSupplementalJson"));
      return;
    }
    setStagedFile(file);
  };

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!stagedFile) return;
      const payload: SupplementalArtifactsPayload = {
        [`${kind}_file`]: stagedFile,
      };
      return await addSupplementalArtifacts(versionId, payload);
    },
    onSuccess: (updated) => {
      setStagedFile(null);
      toast.success(t("workspace.supplementalSuccess"));
      queryClient.setQueryData(evolutionQueryKeys.snapshot(versionId), updated);
      void queryClient.invalidateQueries({
        queryKey: evolutionQueryKeys.versions(projectId),
      });
      void queryClient.invalidateQueries({
        queryKey: evolutionQueryKeys.snapshot(versionId),
      });
      void queryClient.invalidateQueries({
        queryKey: overviewQueryKeys.attributes(projectId, versionId),
      });
      void queryClient.invalidateQueries({
        queryKey: ["catalog", "projects"],
      });
      onSuccess?.();
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, t("workspace.supplementalFailed")));
    },
  });

  return (
    <Card
      as="section"
      padding="lg"
      className={`flex flex-col justify-between ${className}`}
    >
      <div>
        <Title
          icon={icon}
          title={title}
          description={hint}
          badge={
            <Badge variant="neutral">
              {t("workspace.supplementalNotice", "One-time upload")}
            </Badge>
          }
          className="mb-6"
        />

        <StagedFileDropzone
          accept=".json"
          title={t(
            "workspace.dragSupplementalJson",
            "Drag & drop JSON file or browse",
          )}
          subtitle={t("workspace.maxJsonSize", "Supported: .json, max 4MB")}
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
        />
      </div>
    </Card>
  );
}

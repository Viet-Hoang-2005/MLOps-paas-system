import type { PreviewSingleAssetKind } from "@/features/projects/api/previewApi";
import { uploadPreviewSingleAsset } from "@/features/projects/api/previewApi";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Badge } from "@/shared/components/Badge";
import { Button } from "@/shared/components/Button";
import { Card } from "@/shared/components/Card";
import { Placeholder } from "@/shared/components/Placeholder";
import { StagedFileDropzone } from "@/shared/components/StagedFileDropzone";
import { Title } from "@/shared/components/Title";
import { formatBytes } from "@/shared/i18n/formatters";
import { toast } from "@/shared/lib/toastStore";
import { useMutation } from "@tanstack/react-query";
import { GitBranch, Lock } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

export interface AttributeDropzoneCardProps {
  title: string;
  hint: string;
  icon: ReactNode;
  kind: PreviewSingleAssetKind;
  accept: string;
  projectId: string;
  onSuccess: () => void;
  className?: string;
}

export function AttributeDropzoneCard({
  title,
  hint,
  icon,
  kind,
  accept,
  projectId,
  onSuccess,
  className = "",
}: AttributeDropzoneCardProps) {
  const { t } = useTranslation("overview");
  const [stagedFile, setStagedFile] = useState<File | null>(null);

  const handleFileChange = (file: File | null) => {
    if (!file) {
      setStagedFile(null);
      return;
    }
    if (file.size === 0) {
      toast.error(t("workflow.emptyFileError"));
      return;
    }
    const lower = file.name.toLowerCase();
    if (kind === "label_mapping") {
      if (!lower.endsWith(".json")) {
        toast.error(t("workflow.invalidLabelMappingFile"));
        return;
      }
    } else if (!lower.endsWith(".json")) {
      toast.error(t("workflow.invalidJsonFile"));
      return;
    }
    setStagedFile(file);
  };

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!stagedFile) return;
      return await uploadPreviewSingleAsset(projectId, kind, stagedFile);
    },
    onSuccess: () => {
      setStagedFile(null);
      toast.success(t("workflow.attributeUploaded", { name: title }));
      onSuccess();
    },
    onError: (err) => {
      toast.error(getApiErrorMessage(err, t("workflow.uploadFailed")));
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
              {t("workflow.uploadPreviewNoticeTitle")}
            </Badge>
          }
          className="mb-6"
        />

        <StagedFileDropzone
          accept={accept}
          title={t("workflow.selectAttributeFile", { name: title })}
          subtitle={stagedFile ? formatBytes(stagedFile.size) : hint}
          stagedFile={stagedFile}
          onSelectFile={handleFileChange}
          onClearFile={() => setStagedFile(null)}
          onUpload={() => uploadMutation.mutate()}
          uploading={uploadMutation.isPending}
          clearLabel={t("actions.clear", { ns: "common" })}
          uploadLabel={t("workflow.upload")}
        />
      </div>
    </Card>
  );
}

export interface AttributeMissingVersionCardProps {
  title: string;
  hint?: string;
  icon: ReactNode;
  projectId: string;
  versionId?: string;
  className?: string;
}

export function AttributeMissingVersionCard({
  title,
  hint,
  icon,
  projectId,
  versionId,
  className = "",
}: AttributeMissingVersionCardProps) {
  const { t } = useTranslation("overview");
  const navigate = useNavigate();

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
          badge={
            <Badge variant="neutral">
              <Lock className="mr-1 inline h-3 w-3" />
              {t("workflow.immutableBadge")}
            </Badge>
          }
          className="mb-6"
        />

        <Placeholder
          compact
          title={t("workflow.missingAttributeInVersion", { name: title })}
          description={hint || t("workflow.missingAttributeInVersionHint")}
          className="bg-muted/30"
          action={
            versionId ? (
              <Button
                variant="secondary"
                size="sm"
                icon={<GitBranch className="h-4 w-4" />}
                onClick={() =>
                  navigate(
                    `/dashboard/projects/${projectId}/evolution?versionId=${versionId}&tab=details`,
                  )
                }
              >
                {t("workflow.openInEvolution")}
              </Button>
            ) : undefined
          }
        />
      </div>
    </Card>
  );
}

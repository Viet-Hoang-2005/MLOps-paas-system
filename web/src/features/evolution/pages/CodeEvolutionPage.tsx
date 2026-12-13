import { useTheme } from "@/app/theme/useTheme";
import { addSupplementalArtifacts } from "@/features/evolution/api/evolutionApi";
import { evolutionQueryKeys } from "@/features/evolution/queryKeys";
import {
  useRunningSource,
  overviewQueryKeys,
} from "@/features/overview/hooks/useProjectOverview";
import type { ModelVersion } from "@/features/projects/types";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Badge } from "@/shared/components/Badge";
import { Card } from "@/shared/components/Card";
import { CodeViewer } from "@/shared/components/CodeViewer";
import { Loading } from "@/shared/components/Loading";
import { Placeholder } from "@/shared/components/Placeholder";
import { StagedFileDropzone } from "@/shared/components/StagedFileDropzone";
import { Title } from "@/shared/components/Title";
import { toast } from "@/shared/lib/toastStore";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Code, Download, Lock } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

const MAX_SOURCE_CODE_BYTES = 5 * 1024 * 1024; // 5 MB

export interface CodeEvolutionPageProps {
  projectId: string;
  version: ModelVersion;
}

export function CodeEvolutionPage({
  projectId,
  version,
}: CodeEvolutionPageProps) {
  const { t } = useTranslation("evolution");
  const { resolvedTheme } = useTheme();
  const queryClient = useQueryClient();

  const [stagedFile, setStagedFile] = useState<File | null>(null);
  const sourceArtifact = version.artifacts.find(
    (a) => a.kind === "source_code",
  );
  const hasSourceCode = Boolean(sourceArtifact);

  const sourceQuery = useRunningSource(
    hasSourceCode ? projectId : undefined,
    hasSourceCode ? version.id : undefined,
  );

  const codeContent = sourceQuery.data || "";
  const fileName = sourceArtifact?.name || "unknown";

  const handleDownload = () => {
    if (!codeContent) return;
    const blob = new Blob([codeContent], {
      type: "text/x-python;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", fileName);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleFileChange = (file: File | null) => {
    if (!file) {
      setStagedFile(null);
      return;
    }
    if (file.size === 0) {
      toast.error(t("workspace.emptyFileError", "File is empty."));
      return;
    }
    if (file.size > MAX_SOURCE_CODE_BYTES) {
      toast.error(t("workspace.sizeErrorSource"));
      return;
    }
    if (!file.name.toLowerCase().endsWith(".py")) {
      toast.error(t("workspace.formatErrorSource"));
      return;
    }
    setStagedFile(file);
  };

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!stagedFile) return;
      return await addSupplementalArtifacts(version.id, {
        source_code_file: stagedFile,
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
        queryKey: overviewQueryKeys.source(projectId, version.id),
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

  if (hasSourceCode) {
    if (sourceQuery.isLoading) {
      return (
        <Placeholder role="tabpanel" className="flex-1 min-h-105">
          <Loading
            size="lg"
            text={t("workspace.loadingCode", "Loading source code…")}
          />
        </Placeholder>
      );
    }

    return (
      <div className="flex-1 min-h-0 h-full flex flex-col">
        <CodeViewer
          value={codeContent}
          language="python"
          theme={resolvedTheme === "dark" ? "vs-dark" : "light"}
          title={fileName}
          icon={<Code className="h-5 w-5 text-color-primary" />}
          badge={
            <Badge variant="neutral">
              <Lock className="mr-1 inline h-3 w-3" />
              {t("workspace.immutableBadge")}
            </Badge>
          }
          actionButtons={[
            {
              label: t("actions.download", { ns: "common" }),
              icon: <Download className="h-4 w-4" />,
              variant: "secondary",
              onClick: handleDownload,
            },
          ]}
          options={{
            readOnly: true,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            automaticLayout: true,
          }}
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
          icon={<Code className="h-5 w-5 text-color-primary" />}
          title={t("workspace.addSourceCode")}
          description={t("workspace.uploadSourceHint")}
          badge={
            <Badge variant="neutral">
              {t("workspace.supplementalNotice", "One-time upload")}
            </Badge>
          }
        />
      </div>

      <StagedFileDropzone
        accept=".py"
        title={t(
          "workspace.dragSourceCode",
          "Drag & drop Python file (.py) or browse",
        )}
        subtitle={t("workspace.maxSourceSize", "Supported: .py, max 5MB")}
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

export { CodeEvolutionPage as EvolutionCodeTab };

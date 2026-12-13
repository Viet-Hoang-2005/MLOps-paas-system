import { useTranslation } from "react-i18next";
import { Download, FileCode2, FolderOpen, Plus } from "lucide-react";
import { Button } from "@/shared/components/ui/Button";

import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Loading } from "@/shared/components/feedback/Loading";

import { FileViewer } from "./FileViewer";

import { type WorkspaceEntry } from "@/features/training/workspaceTypes";

import { isReadableFile } from "@/features/training/lib/workspaceFiles";

import type { TrainingOutput } from "@/features/training/types";

interface Props {
  activeTab: "input" | "output";
  file?: WorkspaceEntry;
  selectedOutputNode: TrainingOutput | null;
  loading: boolean;
  hasEntries: boolean;
  hasOutputs: boolean;
  inputLoading: boolean;
  outputLoading: boolean;
  busy: boolean;
  readOnly: boolean;
  sampledInput: boolean;
  sampledOutput: boolean;
  selectedText: string;
  outputContent: string;
  preview: boolean;
  outputPreview: boolean;
  onNewFile: () => void;
  onChange: (value: string) => void;
  onDownloadOutput: () => void;
}

export function WorkspaceFilePanel({
  activeTab,
  file,
  selectedOutputNode,
  loading,
  hasEntries,
  hasOutputs,
  inputLoading,
  outputLoading,
  busy,
  readOnly,
  sampledInput,
  sampledOutput,
  selectedText,
  outputContent,
  preview,
  outputPreview,
  onNewFile,
  onChange,
  onDownloadOutput,
}: Props) {
  const { t } = useTranslation("training");
  return (
    <div
      className="relative flex h-125 md:h-full min-h-0 min-w-0 flex-1 flex-col bg-surface"
      aria-busy={loading}
    >
      {loading && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-surface">
          <Loading size="lg" text={t("statuses.loading", { ns: "common" })} />
        </div>
      )}
      {activeTab === "input" ? (
        !hasEntries ? (
          <div className="flex flex-1 flex-col p-4 h-full">
            <Placeholder
              className="h-full w-full flex-1"
              icon={
                <FolderOpen className="h-12 w-12 text-color-muted-foreground" />
              }
              title={t("studio.noFiles")}
              description={t("studio.createFirstFile")}
              action={
                <Button
                  variant="primary"
                  icon={<Plus className="h-4 w-4" />}
                  disabled={readOnly || busy}
                  onClick={onNewFile}
                >
                  {t("workspace.fileDialog.create")}
                </Button>
              }
            />
          </div>
        ) : !file || file.kind === "folder" ? (
          <div className="flex flex-1 flex-col p-4 h-full">
            <Placeholder
              className="h-full w-full flex-1"
              icon={
                <FolderOpen className="h-12 w-12 text-color-muted-foreground" />
              }
              title={t("studio.selectFile")}
              description={t("studio.selectFileHint")}
            />
          </div>
        ) : inputLoading ? (
          <div className="flex flex-1 flex-col p-4 h-full">
            <Placeholder className="h-full w-full flex-1">
              <Loading size="lg" text={t("studio.loadingFile")} />
            </Placeholder>
          </div>
        ) : (
          <FileViewer
            path={file.path}
            content={selectedText}
            readOnly={readOnly || busy || sampledInput}
            notice={sampledInput ? t("studio.sampledCsv") : undefined}
            showMarkdownPreview={preview}
            onChange={onChange}
          />
        )
      ) : !hasOutputs ? (
        <div className="flex flex-1 flex-col p-4 h-full">
          <Placeholder
            className="h-full w-full flex-1"
            icon={
              <FolderOpen className="h-12 w-12 text-color-muted-foreground" />
            }
            title={t("studio.noOutput")}
            description={t("studio.noOutputDescription")}
          />
        </div>
      ) : !selectedOutputNode ? (
        <div className="flex flex-1 flex-col p-4 h-full">
          <Placeholder
            className="h-full w-full flex-1"
            icon={
              <FolderOpen className="h-12 w-12 text-color-muted-foreground" />
            }
            title={t("studio.selectFile")}
            description={t("studio.selectFileHint")}
          />
        </div>
      ) : !isReadableFile(
          selectedOutputNode.relative_path,
          selectedOutputNode.size_bytes,
        ) ? (
        <div className="flex flex-1 flex-col p-4 h-full">
          <Placeholder
            className="h-full w-full flex-1"
            icon={
              <FileCode2 className="h-12 w-12 text-color-muted-foreground" />
            }
            title={selectedOutputNode.relative_path.split("/").pop()}
            description={t("studio.unsupportedPreview")}
            action={
              <Button
                variant="primary"
                icon={<Download className="h-4 w-4" />}
                onClick={onDownloadOutput}
              >
                {t("actions.download", { ns: "common" })}
              </Button>
            }
          />
        </div>
      ) : outputLoading ? (
        <div className="flex flex-1 flex-col p-4 h-full">
          <Placeholder className="h-full w-full flex-1">
            <Loading size="lg" text={t("studio.loadingFile")} />
          </Placeholder>
        </div>
      ) : (
        <FileViewer
          path={selectedOutputNode.relative_path}
          content={outputContent}
          readOnly={true}
          notice={sampledOutput ? t("studio.sampledCsv") : undefined}
          showMarkdownPreview={outputPreview}
        />
      )}
    </div>
  );
}

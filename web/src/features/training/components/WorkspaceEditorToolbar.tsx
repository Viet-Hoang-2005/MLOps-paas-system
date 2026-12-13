import { useTranslation } from "react-i18next";
import {
  Eye,
  HelpCircle,
  KeyRound,
  Play,
  RotateCcw,
  Save,
  Trash2,
} from "lucide-react";
import { Button } from "@/shared/components/ui/Button";



import { PageTabs } from "@/shared/components/layout/PageTabs";

import { type WorkspaceEntry } from "@/features/training/workspaceTypes";

import type { TrainingOutput } from "@/features/training/types";

interface Props {
  activeTab: "input" | "output";
  setActiveTab: (tab: "input" | "output") => void;
  selected: string | null;
  selectedOutput: string | null;
  selectedOutputNode: TrainingOutput | null;
  file?: WorkspaceEntry;
  entryPoint: string;
  readOnly: boolean;
  busy: boolean;
  selectedDirty: boolean;
  hasDirty: boolean;
  hasEntries: boolean;
  preview: boolean;
  outputPreview: boolean;
  onTogglePreview: () => void;
  onToggleOutputPreview: () => void;
  onSetEntryPoint: () => void;
  onSave: () => void;
  onRemoveAll: () => void;
  onResetAll: () => void;
  onOpenEnvironment?: () => void;
  onHelp: () => void;
}

export function WorkspaceEditorToolbar({
  activeTab,
  setActiveTab,
  selected,
  selectedOutput,
  selectedOutputNode,
  file,
  entryPoint,
  readOnly,
  busy,
  selectedDirty,
  hasDirty,
  hasEntries,
  preview,
  outputPreview,
  onTogglePreview,
  onToggleOutputPreview,
  onSetEntryPoint,
  onSave,
  onRemoveAll,
  onResetAll,
  onOpenEnvironment,
  onHelp,
}: Props) {
  const { t } = useTranslation("training");
  return (
    <div className="grid border-b border-border bg-surface md:grid-cols-[minmax(0,1fr)_18rem]">
      {/* Left Column (Editor Header): File Name on left, Action Buttons on right */}
      <div className="flex flex-wrap items-center justify-between px-3 py-1.5 gap-2 min-w-0">
        {/* Left: Selected File Name / Dirty Indicator */}
        <div className="flex items-center gap-1 font-mono text-style-body font-medium text-color-foreground pl-1 min-w-0">
          {activeTab === "input" && selected ? (
            <>
              <span className="truncate max-w-60">{selected}</span>
              {selectedDirty && (
                <span
                  className="text-color-danger font-bold text-style-body"
                  title={t("fields.unsavedChanges", { ns: "common" })}
                >
                  *
                </span>
              )}
            </>
          ) : activeTab === "output" && selectedOutputNode ? (
            <span className="truncate max-w-60">
              {selectedOutputNode.relative_path}
            </span>
          ) : null}
        </div>

        {/* Right: Editor Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {activeTab === "input" ? (
            <>
              {/* Save as Main (Python scripts only) */}
              {file?.kind === "script" && (
                <Button
                  size="sm"
                  variant={entryPoint === file.path ? "primary" : "secondary"}
                  icon={<Play className="h-3.5 w-3.5" />}
                  disabled={readOnly || busy || entryPoint === file.path}
                  onClick={onSetEntryPoint}
                  title={
                    entryPoint === file.path
                      ? t("studio.isMain")
                      : t("studio.saveAsMain")
                  }
                >
                  {entryPoint === file.path
                    ? t("studio.isMain")
                    : t("studio.saveAsMain")}
                </Button>
              )}

              {/* Markdown Preview (.md documents only) */}
              {file?.kind === "document" && (
                <Button
                  size="sm"
                  variant={preview ? "primary" : "secondary"}
                  icon={<Eye className="h-4 w-4" />}
                  onClick={onTogglePreview}
                >
                  {t(preview ? "studio.editor" : "studio.markdownPreview")}
                </Button>
              )}

              {/* Save all (Ctrl+S) */}
              <Button
                size="sm"
                icon={<Save className="h-4 w-4" />}
                disabled={readOnly || busy || !hasDirty}
                onClick={onSave}
                title={`${t("studio.saveAll")} (Ctrl+S)`}
              >
                {t("studio.saveAll")}
              </Button>

              {/* Remove all */}
              <Button
                size="sm"
                variant="secondary"
                icon={<Trash2 className="h-4 w-4" />}
                disabled={readOnly || busy || !hasEntries}
                onClick={onRemoveAll}
                title={t("studio.removeAll")}
              >
                {t("studio.removeAll")}
              </Button>

              {/* Reset all */}
              <Button
                size="sm"
                variant="secondary"
                icon={<RotateCcw className="h-4 w-4" />}
                disabled={readOnly || busy || !hasDirty}
                onClick={onResetAll}
                title={t("studio.resetAll")}
              >
                {t("studio.resetAll")}
              </Button>

              {/* Environment & Secrets */}
              {onOpenEnvironment && (
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<KeyRound className="h-4 w-4" />}
                  disabled={busy}
                  onClick={onOpenEnvironment}
                >
                  {t("studio.environment")}
                </Button>
              )}

              {/* Help */}
              <Button
                size="sm"
                variant="secondary"
                icon={<HelpCircle className="h-4 w-4" />}
                onClick={onHelp}
              >
                {t("studio.help")}
              </Button>
            </>
          ) : (
            selectedOutput?.endsWith(".md") && (
              <Button
                size="sm"
                variant={outputPreview ? "primary" : "secondary"}
                icon={<Eye className="h-4 w-4" />}
                onClick={onToggleOutputPreview}
              >
                {t(outputPreview ? "studio.editor" : "studio.markdownPreview")}
              </Button>
            )
          )}
        </div>
      </div>

      {/* Right Column (DirectoryTree Header Top): PageTabs above DirectoryTree */}
      <div className="flex items-center justify-end px-3 py-1.5 border-t md:border-t-0 md:border-l border-border bg-surface">
        <PageTabs
          className="translate-y-1.5"
          tabClassName="w-20 justify-center"
          tabs={[
            {
              label: t("studio.input"),
              isActive: activeTab === "input",
              onClick: () => setActiveTab("input"),
            },
            {
              label: t("studio.output", "Output"),
              isActive: activeTab === "output",
              onClick: () => setActiveTab("output"),
            },
          ]}
        />
      </div>
    </div>
  );
}

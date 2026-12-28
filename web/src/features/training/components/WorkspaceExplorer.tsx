import type { Dispatch, SetStateAction } from "react";
import type { SourceTreeNode } from "@/shared/types/sourceTreeModel";

import { type DragEvent } from "react";
import { useTranslation } from "react-i18next";
import { Download, FilePlus, FolderPlus, PenLine, Trash2 } from "lucide-react";
import { Button } from "@/shared/components/ui/Button";

import { Loading } from "@/shared/components/feedback/Loading";

import { DirectoryTree } from "./DirectoryTree";

interface Props {
  activeTab: "input" | "output";
  loading: boolean;
  readOnly: boolean;
  busy: boolean;
  canEdit: boolean;
  canDownloadInput: boolean;
  canDownloadOutput: boolean;
  hasOutputs: boolean;
  selected: string | null;
  selectedOutput: string | null;
  setSelected: Dispatch<SetStateAction<string | null>>;
  setSelectedOutput: Dispatch<SetStateAction<string | null>>;
  nodes: SourceTreeNode[];
  outputNodes: SourceTreeNode[];
  dirty: Record<string, string>;
  entryPoint: string;
  expanded: Set<string>;
  expandedOutputFolders: Set<string>;
  setExpanded: Dispatch<SetStateAction<Set<string>>>;
  setExpandedOutputFolders: Dispatch<SetStateAction<Set<string>>>;
  move: (path: string, folder: string) => Promise<void>;
  drop: (event: DragEvent, folder: string) => void;
  onNewFile: () => void;
  onNewFolder: () => void;
  onEdit: () => void;
  onDownloadInput: () => void;
  onDownloadOutput: () => void;
  onDeleteInput: () => void;
  onDeleteOutputs: () => void;
}

export function WorkspaceExplorer({
  activeTab,
  loading,
  readOnly,
  busy,
  canEdit,
  canDownloadInput,
  canDownloadOutput,
  hasOutputs,
  selected,
  selectedOutput,
  setSelected,
  setSelectedOutput,
  nodes,
  outputNodes,
  dirty,
  entryPoint,
  expanded,
  expandedOutputFolders,
  setExpanded,
  setExpandedOutputFolders,
  move,
  drop,
  onNewFile,
  onNewFolder,
  onEdit,
  onDownloadInput,
  onDownloadOutput,
  onDeleteInput,
  onDeleteOutputs,
}: Props) {
  const { t } = useTranslation("training");
  return (
    <div
      className="relative flex min-h-0 flex-col overflow-hidden border-l border-border bg-surface shrink-0"
      aria-busy={loading}
    >
      {loading && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-surface">
          <Loading size="lg" text={t("statuses.loading", { ns: "common" })} />
        </div>
      )}
      {/* Explorer Header */}
      <div className="flex items-center justify-between border-b border-border p-2 text-color-muted-foreground">
        <span className="pl-2 text-style-overline uppercase text-color-muted-foreground font-semibold">
          {activeTab === "input"
            ? t("studio.input")
            : t("studio.output", "Output")}
        </span>
        <div className="flex items-center gap-1">
          {activeTab === "input" ? (
            <>
              <Button
                size="icon"
                variant="ghost"
                icon={<FilePlus className="h-4 w-4" />}
                onClick={onNewFile}
                title={t("workspace.fileDialog.create")}
                aria-label={t("workspace.fileDialog.create")}
                disabled={readOnly || busy}
                className="h-7 w-7 text-color-foreground"
              />
              <Button
                size="icon"
                variant="ghost"
                icon={<FolderPlus className="h-4 w-4" />}
                onClick={onNewFolder}
                title={t("studio.newFolder")}
                aria-label={t("studio.newFolder")}
                disabled={readOnly || busy}
                className="h-7 w-7 text-color-foreground"
              />
              <Button
                size="icon"
                variant="ghost"
                icon={<PenLine className="h-4 w-4" />}
                onClick={onEdit}
                title={t("studio.edit")}
                aria-label={t("studio.edit")}
                disabled={readOnly || busy || !selected || !canEdit}
                className="h-7 w-7 text-color-foreground"
              />
              <Button
                size="icon"
                variant="ghost"
                icon={<Download className="h-4 w-4" />}
                onClick={onDownloadInput}
                title={t("actions.download", { ns: "common" })}
                aria-label={t("actions.download", { ns: "common" })}
                disabled={busy || !canDownloadInput}
                className="h-7 w-7 text-color-foreground"
              />
              <Button
                size="icon"
                variant="ghost"
                icon={<Trash2 className="h-4 w-4" />}
                onClick={onDeleteInput}
                title={t("actions.delete", { ns: "common" })}
                aria-label={t("actions.delete", { ns: "common" })}
                disabled={readOnly || busy || !selected}
                className="h-7 w-7 text-color-danger hover:text-color-danger-hover"
              />
            </>
          ) : (
            <>
              <Button
                size="icon"
                variant="ghost"
                icon={<Download className="h-4 w-4" />}
                onClick={onDownloadOutput}
                title={t("actions.download", { ns: "common" })}
                aria-label={t("actions.download", { ns: "common" })}
                disabled={busy || !canDownloadOutput}
                className="h-7 w-7 text-color-foreground"
              />
              <Button
                size="icon"
                variant="ghost"
                icon={<Trash2 className="h-4 w-4" />}
                onClick={onDeleteOutputs}
                title={t("actions.delete", { ns: "common" })}
                aria-label={t("actions.delete", { ns: "common" })}
                disabled={busy || !hasOutputs}
                className="h-7 w-7 text-color-danger hover:text-color-danger-hover"
              />
            </>
          )}
        </div>
      </div>

      {/* DirectoryTree with Drag & Drop */}
      <div
        className="custom-scrollbar min-h-0 flex-1 overflow-y-auto p-2"
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            if (activeTab === "input") setSelected(null);
            else setSelectedOutput(null);
          }
        }}
        onDragOver={
          activeTab === "input" && !readOnly
            ? (event) => event.preventDefault()
            : undefined
        }
        onDrop={
          activeTab === "input" && !readOnly
            ? (event) => {
                event.preventDefault();
                drop(event, "");
              }
            : undefined
        }
      >
        {activeTab === "input" ? (
          nodes.length === 0 ? (
            <p className="p-4 text-center text-style-body text-color-muted-foreground">
              {t("studio.noFiles")}
            </p>
          ) : (
            <DirectoryTree
              nodes={nodes}
              selectedPath={selected}
              onSelect={(path) =>
                setSelected((current) => (current === path ? null : path))
              }
              unsavedContents={dirty}
              currentEntryPoint={entryPoint}
              expandedFolders={expanded}
              toggleFolder={(path) =>
                setExpanded((current) => {
                  const next = new Set(current);
                  if (next.has(path)) next.delete(path);
                  else next.add(path);
                  return next;
                })
              }
              onMove={
                !readOnly && !busy
                  ? (path, folder) => void move(path, folder)
                  : undefined
              }
              onDropFiles={!readOnly && !busy ? drop : undefined}
            />
          )
        ) : outputNodes.length === 0 ? (
          <p className="p-4 text-center text-style-caption text-color-muted-foreground">
            {t("studio.noOutput")}
          </p>
        ) : (
          <DirectoryTree
            nodes={outputNodes}
            selectedPath={selectedOutput}
            onSelect={(path) =>
              setSelectedOutput((current) => (current === path ? null : path))
            }
            unsavedContents={{}}
            expandedFolders={expandedOutputFolders}
            toggleFolder={(path) =>
              setExpandedOutputFolders((current) => {
                const next = new Set(current);
                if (next.has(path)) next.delete(path);
                else next.add(path);
                return next;
              })
            }
          />
        )}
      </div>
    </div>
  );
}

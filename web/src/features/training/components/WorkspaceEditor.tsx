import { WorkspaceEditorToolbar } from "./WorkspaceEditorToolbar";
import { WorkspaceExplorer } from "./WorkspaceExplorer";
import { WorkspaceFilePanel } from "./WorkspaceFilePanel";
import { useWorkspaceDraft } from "@/features/training/hooks/useWorkspaceDraft";
import {
  useWorkspaceFilePreview,
  workspaceDownloads,
} from "@/features/training/hooks/useWorkspaceFilePreview";
import type { WorkspaceWrite } from "@/features/training/hooks/useWorkspaceWrites";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useState,
  type DragEvent,
} from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";

import { Loading } from "@/shared/components/feedback/Loading";
import BaseDialog from "@/shared/components/dialogs/BaseDialog";
import { Input } from "@/shared/components/ui/Input";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";

import { toast } from "@/shared/lib/toastStore";
import { InputFileDialog } from "./InputFileDialog";
import type { InputFileSelection } from "@/features/training/types";
import { HelpDialog } from "./HelpDialog";


import {
  type TrainingWorkspace,
  type WorkspaceEntry,
} from "@/features/training/workspaceTypes";
import { CSV_PREVIEW_BYTES } from "@/shared/api/csvPreview";

import {
  droppedEntries,
  kindForPath,
  workspaceTree,
} from "@/features/training/lib/workspaceFiles";
import { hasDownloadableFiles } from "@/features/training/lib/downloadSelection";
import type { TrainingOutput } from "@/features/training/types";

export interface WorkspaceEditorHandle {
  saveAll: () => Promise<number>;
}

interface Props {
  workspace: TrainingWorkspace;
  entries: WorkspaceEntry[];
  outputs?: TrainingOutput[];
  runId?: string;
  inputSource?: "workspace" | "snapshot";
  entryPoint: string;
  readOnly: boolean;
  onRefresh: () => Promise<TrainingWorkspace>;
  onDirty: (dirty: boolean) => void;
  write: WorkspaceWrite;
  externallyBusy?: boolean;
  loading?: boolean;
  onBusy: (busy: boolean) => void;
  onOpenEnvironment?: () => void;
  onDeleteOutputs?: () => Promise<void>;
}

export const WorkspaceEditor = forwardRef<WorkspaceEditorHandle, Props>(
  function WorkspaceEditor(
    {
      workspace,
      entries,
      outputs = [],
      runId,
      inputSource,
      entryPoint,
      readOnly,
      externallyBusy = false,
      loading = false,
      onRefresh,
      onDirty,
      write,
      onBusy,
      onOpenEnvironment,
      onDeleteOutputs,
    },
    ref,
  ) {
    const { t } = useTranslation("training");
    const [activeTab, setActiveTab] = useState<"input" | "output">("input");
    const [selected, setSelected] = useState<string | null>(null);
    const [selectedOutputByRun, setSelectedOutputByRun] = useState<{
      runId: string | undefined;
      path: string | null;
    }>({ runId, path: null });
    const selectedOutput =
      selectedOutputByRun.runId === runId ? selectedOutputByRun.path : null;
    const setSelectedOutput = (
      next: string | null | ((current: string | null) => string | null),
    ) => {
      setSelectedOutputByRun((prev) => {
        const current = prev.runId === runId ? prev.path : null;
        return {
          runId,
          path: typeof next === "function" ? next(current) : next,
        };
      });
    };
    const [expanded, setExpanded] = useState<Set<string>>(new Set());
    const [expandedOutputFolders, setExpandedOutputFolders] = useState<
      Set<string>
    >(new Set());
    const [dialog, setDialog] = useState<
      "new" | "edit" | "folder" | "edit-folder" | null
    >(null);
    const [folderName, setFolderName] = useState("");
    const [folderParent, setFolderParent] = useState("");
    const [folderError, setFolderError] = useState("");
    const [editingFolder, setEditingFolder] = useState<WorkspaceEntry | null>(
      null,
    );
    const [deleting, setDeleting] = useState(false);
    const [removeAllOpen, setRemoveAllOpen] = useState(false);
    const [resetAllOpen, setResetAllOpen] = useState(false);
    const [deletingOutputs, setDeletingOutputs] = useState(false);
    const [helpOpen, setHelpOpen] = useState(false);
    const [preview, setPreview] = useState(false);
    const [outputPreviewByRun, setOutputPreviewByRun] = useState<{
      runId: string | undefined;
      value: boolean;
    }>({ runId, value: false });
    const outputPreview =
      outputPreviewByRun.runId === runId ? outputPreviewByRun.value : false;
    const setOutputPreview = (value: boolean) =>
      setOutputPreviewByRun({ runId, value });

    const file = entries.find((entry) => entry.path === selected);
    const parent =
      file?.kind === "folder"
        ? file.path
        : selected?.includes("/")
          ? selected.slice(0, selected.lastIndexOf("/"))
          : "";
    const nodes = useMemo(() => workspaceTree(entries), [entries]);

    const outputNodes = useMemo(() => {
      const virtualEntries: WorkspaceEntry[] = (outputs ?? []).map((out) => ({
        id: out.id,
        path: out.relative_path,
        kind: out.relative_path.endsWith(".csv")
          ? "data"
          : out.relative_path.endsWith(".py")
            ? "script"
            : "document",
        size_bytes: out.size_bytes,
        download_url: "",
      }));
      return workspaceTree([
        { id: "model-root", path: "Model", kind: "folder", size_bytes: 0 },
        {
          id: "metadata-root",
          path: "Metadata",
          kind: "folder",
          size_bytes: 0,
        },
        ...virtualEntries,
      ]);
    }, [outputs]);

    const selectedOutputNode = useMemo(() => {
      if (!selectedOutput) return null;
      return (
        outputs.find((out) => out.relative_path === selectedOutput) || null
      );
    }, [outputs, selectedOutput]);

    const resolvedInputSource =
      inputSource ?? (runId ? "snapshot" : "workspace");
    const useSnapshotInput =
      resolvedInputSource === "snapshot" && Boolean(runId);
    const scope = useSnapshotInput && runId ? runId : workspace.id;
    const key = (path: string) => `${scope}:${path}`;
    const sampledInput =
      file?.kind === "data" && file.size_bytes > CSV_PREVIEW_BYTES;
    const sampledOutput = Boolean(
      selectedOutputNode &&
      /\.csv$/i.test(selectedOutputNode.relative_path) &&
      selectedOutputNode.size_bytes > CSV_PREVIEW_BYTES,
    );

    const { contents, setContents, outputContents, setOutputContents } =
      useWorkspaceFilePreview({
        scope,
        file,
        runId,
        useSnapshotInput,
        sampledInput,
        selectedOutputNode,
      });
    const {
      busy,
      dirty,
      dirtyRef,
      setDirty,
      saveEntry, removeEntry, setEntryPoint,
      refresh,
      saveAll,
      task,
      cleanDraft,
    } = useWorkspaceDraft({
      workspace,
      readOnly,
      externallyBusy,
      onRefresh,
      onBusy,
      onDirty,
      write,
      onFileSaved: (path, content) =>
        setContents((current) => ({ ...current, [key(path)]: content })),
    });
    const selectedText = selected
      ? (dirty[selected] ?? contents[key(selected)] ?? "")
      : "";
    const outputContent = selectedOutputNode
      ? (outputContents[`${runId}:${selectedOutputNode.id}`] ?? "")
      : "";
    useImperativeHandle(ref, () => ({ saveAll }));

    // Shortcut Ctrl+S / Cmd+S
    useEffect(() => {
      const handleKeyDown = (e: KeyboardEvent) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          if (!readOnly && !busy && Object.keys(dirtyRef.current).length > 0) {
            void task(async () => {
              await saveAll();
              toast.success(t("studio.saved", "All changes saved."));
            });
          }
        }
      };
      window.addEventListener("keydown", handleKeyDown);
      return () => window.removeEventListener("keydown", handleKeyDown);
    });

    function openEditFolder(path: string) {
      const target = entries.find(
        (entry) => entry.path === path && entry.kind === "folder",
      );
      if (!target) return;
      setSelected(path);
      setEditingFolder(target);
      setFolderName(path.split("/").pop() ?? path);
      setFolderParent(
        path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "",
      );
      setFolderError("");
      setDialog("edit-folder");
    }

    async function saveSelection(selection: InputFileSelection) {
      await task(async () => {
        await cleanDraft();
        await saveEntry(selection, dialog === "edit" ? file?.id : undefined);
        setDialog(null);
        setSelected(selection.path);
        setContents({});
        await refresh();
      });
    }

    async function move(path: string, folder: string) {
      if (readOnly || path === "requirements.txt") return;
      await task(async () => {
        const current = await cleanDraft();
        const entry = current.entries.find((item) => item.path === path);
        if (!entry) return;
        const destination = folder
          ? `${folder}/${path.split("/").pop()}`
          : path.split("/").pop()!;
        if (destination === path) return;
        await saveEntry({path: destination, kind: entry.kind, file: null}, entry.id);
        setSelected(destination);
        setContents({});
        await refresh();
      });
    }

    function drop(event: DragEvent, folder: string) {
      if (readOnly || busy) return;
      const internal = event.dataTransfer.getData(
        "application/x-training-path",
      );
      if (internal) {
        void move(internal, folder);
        return;
      }
      const dropped = droppedEntries(event);
      void task(async () => {
        const current = await cleanDraft();
        const incoming = await dropped;
        const known = new Set(current.entries.map((entry) => entry.path));
        for (const item of incoming) {
          const path = folder ? `${folder}/${item.path}` : item.path;
          const isFolder = !item.file;
          if (known.has(path)) {
            if (
              isFolder &&
              current.entries.some(
                (entry) => entry.path === path && entry.kind === "folder",
              )
            )
              continue;
            throw new Error(t("studio.pathExists", { path }));
          }
          if (item.file) {
            await saveEntry({
              path,
              kind: kindForPath(path),
              file: item.file,
            });
          } else {
            await saveEntry({ path, kind: "folder", file: null });
          }
          known.add(path);
        }
        await refresh();
      });
    }

    const canDownloadInput = hasDownloadableFiles(
      entries
        .filter((entry) => entry.kind !== "folder")
        .map((entry) => entry.path),
      selected,
    );
    const canDownloadOutput =
      !workspace.outputs_purged_at &&
      hasDownloadableFiles(
        outputs.map((output) => output.relative_path),
        selectedOutput,
      );

    const { download, handleDownloadOutput } = workspaceDownloads({
      workspace,
      runId,
      useSnapshotInput,
      readOnly,
      selected,
      selectedOutput,
      outputs,
      canDownloadInput,
      canDownloadOutput,
      cleanDraft,
    });

    async function removeAll() {
      if (readOnly || busy) return;
      await task(async () => {
        const current = await cleanDraft();
        const entries = current.entries;
        const folders = entries.filter((entry) => entry.kind === "folder");
        const roots = entries.filter(
          (entry) =>
            !folders.some((folder) => entry.path.startsWith(folder.path + "/")),
        );
        for (const entry of roots) {
          await removeEntry(entry.id);
        }
        setSelected(null);
        setContents({});
        setDirty({});
        setRemoveAllOpen(false);
        await refresh();
        toast.success(t("studio.allFilesDeleted"));
      });
    }

    function resetAll() {
      setDirty({});
      setContents({});
      setResetAllOpen(false);
      toast.success(t("studio.resetAllSuccess"));
    }

    return (
      <Card className="overflow-hidden shadow-control">
        <WorkspaceEditorToolbar
          activeTab={activeTab}
          setActiveTab={setActiveTab}
          selected={selected}
          selectedOutput={selectedOutput}
          selectedOutputNode={selectedOutputNode}
          file={file}
          entryPoint={entryPoint}
          readOnly={readOnly}
          busy={busy}
          selectedDirty={Boolean(selected && dirty[selected] !== undefined)}
          hasDirty={Object.keys(dirty).length > 0}
          hasEntries={entries.length > 0}
          preview={preview}
          outputPreview={outputPreview}
          onTogglePreview={() => setPreview(!preview)}
          onToggleOutputPreview={() => setOutputPreview(!outputPreview)}
          onSetEntryPoint={() => {
            if (!file) return;
            void task(async () => {
              await setEntryPoint(file.path);
            });
          }}
          onSave={() =>
            void task(async () => {
              await saveAll();
            })
          }
          onRemoveAll={() => setRemoveAllOpen(true)}
          onResetAll={() => setResetAllOpen(true)}
          onOpenEnvironment={onOpenEnvironment}
          onHelp={() => setHelpOpen(true)}
        />
        {/* Main Grid: Left = Viewer, Right = DirectoryTree Explorer */}
        <div className="grid min-h-125 md:h-125 md:grid-cols-[minmax(0,1fr)_18rem]">
          <WorkspaceFilePanel
            activeTab={activeTab}
            file={file}
            selectedOutputNode={selectedOutputNode}
            loading={loading}
            hasEntries={entries.length > 0}
            hasOutputs={outputs.length > 0}
            inputLoading={Boolean(
              file && contents[key(file.path)] === undefined,
            )}
            outputLoading={Boolean(
              selectedOutputNode &&
              outputContents[`${runId}:${selectedOutputNode.id}`] === undefined,
            )}
            busy={busy}
            readOnly={readOnly}
            sampledInput={sampledInput}
            sampledOutput={sampledOutput}
            selectedText={selectedText}
            outputContent={outputContent}
            preview={preview}
            outputPreview={outputPreview}
            onNewFile={() => setDialog("new")}
            onChange={(value) => {
              if (!readOnly && !sampledInput && file)
                setDirty((current) => ({ ...current, [file.path]: value }));
            }}
            onDownloadOutput={() =>
              void task(() => handleDownloadOutput(selectedOutputNode), false)
            }
          />
          <WorkspaceExplorer
            activeTab={activeTab}
            loading={loading}
            readOnly={readOnly}
            busy={busy}
            canEdit={Boolean(file)}
            canDownloadInput={canDownloadInput}
            canDownloadOutput={canDownloadOutput}
            hasOutputs={outputs.length > 0}
            selected={selected}
            selectedOutput={selectedOutput}
            setSelected={setSelected}
            setSelectedOutput={setSelectedOutput}
            nodes={nodes}
            outputNodes={outputNodes}
            dirty={dirty}
            entryPoint={entryPoint}
            expanded={expanded}
            expandedOutputFolders={expandedOutputFolders}
            setExpanded={setExpanded}
            setExpandedOutputFolders={setExpandedOutputFolders}
            move={move}
            drop={drop}
            onNewFile={() => setDialog("new")}
            onNewFolder={() => {
              setEditingFolder(null);
              setFolderName("");
              setFolderParent(parent);
              setFolderError("");
              setDialog("folder");
            }}
            onEdit={() => {
              if (!selected || !file) return;
              if (file.kind === "folder") openEditFolder(file.path);
              else setDialog("edit");
            }}
            onDownloadInput={() => void task(download, false)}
            onDownloadOutput={() =>
              void task(() => handleDownloadOutput(), false)
            }
            onDeleteInput={() => setDeleting(true)}
            onDeleteOutputs={() => setDeletingOutputs(true)}
          />
        </div>

        {/* Dialogs */}
        {(dialog === "new" ||
          (dialog === "edit" && file && file.kind !== "folder")) && (
          <InputFileDialog
            key={`${dialog}:${selected}`}
            existing={
              dialog === "edit" && file && file.kind !== "folder"
                ? { path: file.path, kind: file.kind }
                : undefined
            }
            parentPath={parent}
            hasRequirements={entries.some(
              (entry) => entry.path === "requirements.txt",
            )}
            saving={busy}
            onClose={() => setDialog(null)}
            onSave={(selection) => void saveSelection(selection)}
          />
        )}

        {(dialog === "folder" || dialog === "edit-folder") && (
          <BaseDialog
            title={
              dialog === "edit-folder"
                ? t("studio.editFolder")
                : t("studio.newFolder")
            }
            onClose={() => setDialog(null)}
          >
            <form
              className="flex flex-col gap-section"
              onSubmit={(event) => {
                event.preventDefault();
                const name = folderName.trim();
                if (
                  !name ||
                  name === "." ||
                  name === ".." ||
                  /[\\/]/.test(name) ||
                  Array.from(name).some(
                    (character) => character.charCodeAt(0) < 32,
                  )
                ) {
                  setFolderError(t("studio.invalidFolderName"));
                  return;
                }
                const path = folderParent ? `${folderParent}/${name}` : name;
                const isEdit = dialog === "edit-folder" && editingFolder;
                if (isEdit && path === editingFolder.path) {
                  setDialog(null);
                  return;
                }
                if (
                  entries.some(
                    (entry) =>
                      entry.path === path &&
                      (!isEdit || entry.id !== editingFolder.id),
                  )
                ) {
                  setFolderError(t("studio.pathExists", { path }));
                  return;
                }
                void task(async () => {
                  await cleanDraft();
                  await saveEntry(
                    {
                      path,
                      kind: "folder",
                      file: null,
                    },
                    isEdit ? editingFolder.id : undefined,
                  );
                  setSelected(path);
                  if (isEdit) {
                    const oldPath = editingFolder.path;
                    setExpanded((prev) => {
                      const next = new Set<string>();
                      for (const item of prev) {
                        if (item === oldPath) next.add(path);
                        else if (item.startsWith(`${oldPath}/`)) {
                          next.add(`${path}${item.slice(oldPath.length)}`);
                        } else {
                          next.add(item);
                        }
                      }
                      return next;
                    });
                    setContents({});
                  } else if (folderParent) {
                    setExpanded((current) =>
                      new Set(current).add(folderParent),
                    );
                  }
                  setDialog(null);
                  await refresh();
                });
              }}
            >
              <Input
                label={t("studio.folderName")}
                value={folderName}
                required
                maxLength={255}
                autoFocus
                disabled={busy}
                error={folderError || undefined}
                onChange={(event) => {
                  setFolderName(event.target.value);
                  setFolderError("");
                }}
              />
              <div className="flex justify-end gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setDialog(null)}
                >
                  {t("actions.cancel", { ns: "common" })}
                </Button>
                <Button type="submit" loading={busy}>
                  {dialog === "edit-folder"
                    ? t("actions.save", { ns: "common" })
                    : t("workspace.fileDialog.createAction")}
                </Button>
              </div>
            </form>
          </BaseDialog>
        )}

        {/* Confirm: Delete single file */}
        <ConfirmDialog
          open={deleting}
          title={t("actions.delete", { ns: "common" })}
          description={t("studio.deleteConfirm")}
          confirmText={t("actions.delete", { ns: "common" })}
          tone="danger"
          onCancel={() => setDeleting(false)}
          onConfirm={() =>
            void task(async () => {
              await cleanDraft();
              if (file) await removeEntry(file.id);
              setDeleting(false);
              setSelected(null);
              setContents({});
              await refresh();
            })
          }
        />

        {/* Confirm: Remove all */}
        <ConfirmDialog
          open={removeAllOpen}
          title={t("studio.removeAllTitle")}
          description={t("studio.removeAllConfirm")}
          confirmText={t("studio.removeAll")}
          tone="danger"
          onCancel={() => setRemoveAllOpen(false)}
          onConfirm={() => void removeAll()}
        />

        {/* Confirm: Reset all */}
        <ConfirmDialog
          open={resetAllOpen}
          title={t("studio.resetAllTitle")}
          description={t("studio.resetAllConfirm")}
          confirmText={t("studio.resetAll")}
          tone="danger"
          onCancel={() => setResetAllOpen(false)}
          onConfirm={resetAll}
        />

        {/* Confirm: Delete outputs */}
        <ConfirmDialog
          open={deletingOutputs}
          title={t("actions.delete", { ns: "common" })}
          description={t("studio.deleteOutputConfirm")}
          confirmText={t("actions.delete", { ns: "common" })}
          tone="danger"
          onCancel={() => setDeletingOutputs(false)}
          onConfirm={() =>
            void task(async () => {
              if (onDeleteOutputs) {
                await onDeleteOutputs();
                setSelectedOutput(null);
                setOutputContents({});
                setDeletingOutputs(false);
                toast.success(t("studio.outputDeleted"));
              }
            })
          }
        />

        {/* Help Guide Dialog */}
        {helpOpen && <HelpDialog onClose={() => setHelpOpen(false)} />}
      </Card>
    );
  },
);

export function WorkspaceEditorLoading() {
  const { t } = useTranslation("training");
  return (
    <Card className="overflow-hidden" aria-busy="true">
      <div className="h-14 border-b border-border" />
      <div className="grid min-h-125 md:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="flex min-h-64 items-center justify-center">
          <Loading size="lg" text={t("statuses.loading", { ns: "common" })} />
        </div>
        <div className="flex min-h-64 items-center justify-center border-l border-border">
          <Loading size="lg" text={t("statuses.loading", { ns: "common" })} />
        </div>
      </div>
    </Card>
  );
}

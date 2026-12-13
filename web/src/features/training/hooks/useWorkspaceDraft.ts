import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { isTrainingRevisionConflict } from "@/features/training/api/trainingApi";
import { saveWorkspaceEntry, deleteWorkspaceEntry, updateTrainingWorkspace } from "@/features/training/api/workspaceApi";
import { trainingQueryKeys } from "@/features/training/queryKeys";
import type { TrainingWorkspace } from "@/features/training/workspaceTypes";
import type { WorkspaceWrite } from "./useWorkspaceWrites";
import { toast } from "@/shared/lib/toastStore";
import { getApiErrorMessage } from "@/shared/api/errors";

interface DraftOptions {
  workspace: TrainingWorkspace;
  readOnly: boolean;
  externallyBusy: boolean;
  write: WorkspaceWrite;
  onRefresh: () => Promise<TrainingWorkspace>;
  onDirty: (dirty: boolean) => void;
  onBusy: (busy: boolean) => void;
  onFileSaved: (path: string, content: string) => void;
}

export function useWorkspaceDraft({
  workspace,
  readOnly,
  externallyBusy,
  write,
  onRefresh,
  onDirty,
  onBusy,
  onFileSaved,
}: DraftOptions) {
  const client = useQueryClient();
  const { t } = useTranslation("training");
  const [dirty, setRenderedDirty] = useState<Record<string, string>>({});
  const dirtyRef = useRef(dirty);
  function setDirty(
    next:
      | Record<string, string>
      | ((current: Record<string, string>) => Record<string, string>),
  ) {
    dirtyRef.current =
      typeof next === "function" ? next(dirtyRef.current) : next;
    setRenderedDirty(dirtyRef.current);
  }
  const workspaceRef = useRef(workspace);
  useEffect(() => {
    if (workspace.revision >= workspaceRef.current.revision) workspaceRef.current = workspace;
  }, [workspace]);
  function latestWorkspace(): TrainingWorkspace {
    const cached = client.getQueryData<TrainingWorkspace>(
      trainingQueryKeys.workspace(workspace.id),
    );
    if (cached && cached.revision > workspaceRef.current.revision) {
      workspaceRef.current = cached;
    }
    return workspaceRef.current;
  }
  const pending = useRef(false);
  const needsReload = useRef(false);
  const [localBusy, setBusy] = useState(false);
  const busy = localBusy || externallyBusy;
  useEffect(() => {
    onDirty(Object.keys(dirty).length > 0);
  }, [dirty, onDirty]);

  async function refresh() {
    const next = await onRefresh();
    workspaceRef.current = next;
    return next;
  }

  async function saveAll() {
    if (needsReload.current) throw new Error(t("studio.reload"));
    if (readOnly && Object.keys(dirtyRef.current).length)
      throw new Error(t("studio.locked"));
    const base = latestWorkspace();
    const startingRevision = base.revision;
    let revision = startingRevision;
    for (const [path, content] of Object.entries(dirtyRef.current)) {
      const current = latestWorkspace();
      const entry = current.entries.find((item) => item.path === path);
      if (!entry || entry.kind === "folder")
        throw new Error(t("studio.reload"));
      let result;
      try {
        result = await saveWorkspaceEntry(
          workspace.id,
          revision,
          { path, kind: entry.kind, file: null },
          entry.id,
          content,
        );
      } catch (error) {
        if (isTrainingRevisionConflict(error)) needsReload.current = true;
        throw error;
      }
      revision = result.revision;
      workspaceRef.current = { ...workspaceRef.current, revision };
      onFileSaved(path, content);
      setDirty((currentDirty) => {
        const next = { ...currentDirty };
        if (next[path] === content) delete next[path];
        return next;
      });
    }
    if (revision !== startingRevision) await refresh();
    return revision;
  }

  async function task(action: () => Promise<void>, invalidateOnError = true) {
    if (pending.current || externallyBusy) return;
    pending.current = true;
    setBusy(true);
    onBusy(true);
    try {
      await write(action);
    } catch (error) {
      if (invalidateOnError && isTrainingRevisionConflict(error)) {
        needsReload.current = true;
      }
      toast.error(getApiErrorMessage(error, t("studio.failed")));
    } finally {
      pending.current = false;
      setBusy(false);
      onBusy(false);
    }
  }

  async function cleanDraft() {
    await saveAll();
    return latestWorkspace();
  }

  async function saveEntry(selection: Parameters<typeof saveWorkspaceEntry>[2], entryId?: string) {
    const current = latestWorkspace();
    const result = await saveWorkspaceEntry(current.id, current.revision, selection, entryId);
    workspaceRef.current = { ...current, revision: result.revision };
    return result;
  }

  async function removeEntry(entryId: string) {
    const current = latestWorkspace();
    const { revision } = await deleteWorkspaceEntry(current.id, entryId, current.revision);
    workspaceRef.current = { ...current, revision };
  }

  async function setEntryPoint(path: string) {
    const {id, revision} = await cleanDraft();
    workspaceRef.current = await updateTrainingWorkspace(id, revision, {entry_point: path});
    await refresh();
  }

  return {
    saveEntry, removeEntry, setEntryPoint,
    busy,
    dirty,
    dirtyRef,
    setDirty,
    refresh,
    saveAll,
    task,
    cleanDraft,
  };
}

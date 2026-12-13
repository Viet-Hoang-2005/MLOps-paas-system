import { useCallback, useEffect, useRef } from "react";
import {useTranslation} from "react-i18next";
import type { RefObject } from "react";
import {
  isRunResponseError,
  updateTrainingWorkspace,
} from "@/features/training/api/workspaceApi";
import type { WorkspaceWrite } from "./useWorkspaceWrites";
import type { TrainingWorkspace } from "@/features/training/workspaceTypes";
import type { TrainingJob } from "@/features/training/types";

type Settings = Parameters<typeof updateTrainingWorkspace>[2];

interface Options {
  enabled: boolean;
  initialized: RefObject<string>;
  scope: string;
  settings: Settings | null;
  editor: RefObject<{ saveAll: () => Promise<number> } | null>;
  write: WorkspaceWrite;
  refresh: () => Promise<TrainingWorkspace>;
  update: (revision: number, settings: Settings) => Promise<TrainingWorkspace>;
  run: (revision: number, key: string) => Promise<TrainingJob>;
  onError: (error: unknown) => void;
}

export function useWorkspaceStart({
  enabled,
  initialized,
  scope,
  settings,
  editor,
  write,
  refresh,
  update,
  run,
  onError,
}: Options) {
  const {t} = useTranslation("training");
  const starting = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const runKey = useRef<string | null>(null);
  const latest = useRef({ settings, onError });
  useEffect(() => { latest.current = {settings, onError}; }, [settings, onError]);
  useEffect(() => {
    runKey.current = null;
  }, [scope]);

  const persist = useCallback(async () => {
    const settingsToSave = latest.current.settings;
    const editorRevision = await editor.current?.saveAll();
    const current = await refresh();
    if (current.status !== "ready") throw new Error(t("studio.locked"));
    if (editorRevision !== undefined && current.revision !== editorRevision) {
      throw new Error(t("studio.reload"));
    }
    if (
      !settingsToSave ||
      Object.entries(settingsToSave).every(
        ([key, value]) => current[key as keyof TrainingWorkspace] === value,
      )
    )
      return current.revision;
    const saved = await update(current.revision, settingsToSave);
    await refresh();
    return saved.revision;
  }, [editor, refresh, update, t]);

  useEffect(() => {
    if (!enabled || !settings || starting.current || initialized.current !== scope) return;
    timer.current = setTimeout(() => {
      void write(async () => {
        if (!starting.current) await persist();
      })
        .then(
          () => latest.current.onError(null),
          (error: unknown) => latest.current.onError(error),
        );
    }, 400);
    return () => clearTimeout(timer.current);
  }, [enabled, initialized, scope, settings, persist, write]);

  async function start() {
    if (starting.current) return;
    starting.current = true;
    clearTimeout(timer.current);
    try {
      return await write(async () => {
        let revision: number;
        try {
          revision = await persist();
          latest.current.onError(null);
        } catch (error) {
          latest.current.onError(error);
          throw error;
        }
        runKey.current ??= crypto.randomUUID();
        try {
          const job = await run(revision, runKey.current);
          runKey.current = null;
          return job;
        } catch (error) {
          if (isRunResponseError(error)) runKey.current = null;
          throw error;
        }
      });
    } finally {
      starting.current = false;
    }
  }

  return { start, isStarting: () => starting.current };
}

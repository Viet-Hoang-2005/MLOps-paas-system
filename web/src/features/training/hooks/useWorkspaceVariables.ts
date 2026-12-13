import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  deleteWorkspaceSecret,
  putWorkspaceSecret,
  updateTrainingWorkspace,
} from "@/features/training/api/workspaceApi";
import { trainingQueryKeys } from "@/features/training/queryKeys";
import type { TrainingWorkspace } from "@/features/training/workspaceTypes";
import type { WorkspaceWrite } from "./useWorkspaceWrites";

export function useWorkspaceVariables(
  workspace: TrainingWorkspace,
  readOnly: boolean,
  write: WorkspaceWrite,
  refresh: () => Promise<TrainingWorkspace>,
) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  async function apply(
    action: (current: TrainingWorkspace) => Promise<unknown>,
  ) {
    if (pending.current || readOnly) return false;
    pending.current = true;
    setBusy(true);
    try {
      await write(async () => {
        const current =
          client.getQueryData<TrainingWorkspace>(
            trainingQueryKeys.workspace(workspace.id),
          ) ?? workspace;
        await action(current);
        await refresh();
      });
      return true;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return {
    busy,
    saveEnvironment: (name: string, value: string, oldName: string | null) =>
      apply((current) => {
        const environment = { ...current.environment };
        if (oldName && oldName !== name) delete environment[oldName];
        environment[name] = value;
        return updateTrainingWorkspace(current.id, current.revision, {
          environment,
        });
      }),
    removeEnvironment: (name: string) =>
      apply((current) => {
        const environment = { ...current.environment };
        delete environment[name];
        return updateTrainingWorkspace(current.id, current.revision, {
          environment,
        });
      }),
    saveSecret: (name: string, value: string) =>
      apply((current) =>
        putWorkspaceSecret(current.id, current.revision, name, value),
      ),
    removeSecret: (name: string) =>
      apply((current) =>
        deleteWorkspaceSecret(current.id, current.revision, name),
      ),
  };
}

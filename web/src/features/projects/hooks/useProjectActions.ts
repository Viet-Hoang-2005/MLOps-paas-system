import { useMutation, useQueryClient } from "@tanstack/react-query";
import { notificationQueryKeys } from "@/features/notifications/queryKeys";
import {
  deleteModelProject,
  patchModelProject,
  updateModelProject,
} from "@/features/projects/api/projectApi";
import {
  invalidateProject,
  removeProjectCache,
} from "@/features/projects/cache";
import type { ModelProjectFormValues } from "@/features/projects/types";

interface ProjectActionCallbacks {
  onUpdated?: () => void;
  afterUpdate?: () => void;
  onDeletionRequested?: () => void;
  afterDelete?: () => void;
}

export function useProjectActions(callbacks: ProjectActionCallbacks = {}) {
  const client = useQueryClient();
  const update = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: ModelProjectFormValues;
    }) => updateModelProject(id, payload),
    onSuccess: async (_, { id }) => {
      callbacks.onUpdated?.();
      await Promise.all([
        invalidateProject(client, id),
        client.invalidateQueries({ queryKey: notificationQueryKeys.all }),
      ]);
      callbacks.afterUpdate?.();
    },
  });
  const patch = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: Partial<ModelProjectFormValues>;
    }) => patchModelProject(id, payload),
    onSuccess: async (_, { id }) => {
      callbacks.onUpdated?.();
      await Promise.all([
        invalidateProject(client, id),
        client.invalidateQueries({ queryKey: notificationQueryKeys.all }),
      ]);
      callbacks.afterUpdate?.();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => deleteModelProject(id),
    onSuccess: async (_, id) => {
      callbacks.onDeletionRequested?.();
      await removeProjectCache(client, id);
      callbacks.afterDelete?.();
    },
  });
  return { update, patch, remove };
}

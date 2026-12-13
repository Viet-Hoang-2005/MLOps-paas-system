import { useEffect, useEffectEvent, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { projectVersionsOptions } from "@/features/evolution/queryOptions";
import { removeVersionCache } from "@/features/evolution/cache";

export function useProjectVersions(
  projectId: string,
  onRemoved?: (ids: string[]) => void,
) {
  const client = useQueryClient();
  const previous = useRef<{ projectId: string; pending: Set<string> } | null>(
    null,
  );
  const notifyRemoved = useEffectEvent((ids: string[]) => onRemoved?.(ids));
  const versions = useQuery({
    ...projectVersionsOptions(projectId),
    enabled: Boolean(projectId),
    staleTime: 0,
    refetchInterval: (query) =>
      query.state.data?.some((version) => version.deletion_requested)
        ? 3000
        : false,
  });

  useEffect(() => {
    const items = versions.data;
    if (!items || !versions.isSuccess) return;
    if (previous.current?.projectId !== projectId) {
      previous.current = { projectId, pending: new Set() };
    }
    const { pending } = previous.current;
    for (const item of items) {
      if (item.deletion_requested) pending.add(item.id);
    }
    const removed = [...pending].filter(
      (id) => !items.some((item) => item.id === id),
    );
    if (!removed.length) return;
    for (const id of removed) pending.delete(id);
    void removeVersionCache(client, projectId, removed);
    notifyRemoved(removed);
  }, [client, projectId, versions.data, versions.isSuccess]);

  return versions;
}

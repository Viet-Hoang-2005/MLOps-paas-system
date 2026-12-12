import { useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ctApi } from "@/features/ct/api/ctApi";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import type { BinaryLabel, LabelRequestDetail } from "@/features/ct/types";

export function useLabelActions(projectId: string, requestId: string) {
  const client = useQueryClient();
  const keys = useRef(new Map<string, string>());
  const detailKey = ctQueryKeys.request(projectId, requestId);
  const refresh = () =>
    client.invalidateQueries({ queryKey: ctQueryKeys.project(projectId) });

  function idempotencyKey(action: string) {
    const existing = keys.current.get(action);
    if (existing) return existing;
    const key = crypto.randomUUID();
    keys.current.set(action, key);
    return key;
  }

  const feedback = useMutation({
    mutationFn: ({ itemId, label }: { itemId: string; label: BinaryLabel }) =>
      ctApi.feedback(
        projectId,
        requestId,
        itemId,
        label,
        idempotencyKey(`${itemId}/${label}`),
      ),
    onSuccess: async (result) => {
      await client.cancelQueries({ queryKey: detailKey });
      client.setQueryData<LabelRequestDetail>(detailKey, (current) => {
        if (!current) return current;
        const items = current.items.map((item) =>
          item.id === result.item_id
            ? { ...item, status: result.status }
            : item,
        );
        const status =
          current.status === "pending" &&
          items.every((item) => item.status !== "reserved")
            ? "fulfilled"
            : current.status;
        return { ...current, items, status };
      });
      await refresh();
    },
  });
  const cancel = useMutation({
    mutationFn: () =>
      ctApi.cancel(projectId, requestId, idempotencyKey("cancel")),
    onSuccess: async (result) => {
      await client.cancelQueries({ queryKey: detailKey });
      client.setQueryData(detailKey, result);
      await refresh();
    },
  });

  return { feedback, cancel };
}

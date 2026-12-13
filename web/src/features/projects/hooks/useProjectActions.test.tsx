import type { PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import * as projectApi from "@/features/projects/api/projectApi";
import type { ModelProject } from "@/features/projects/types";
import { projectQueryKeys } from "@/features/projects/queryKeys";
import { notificationQueryKeys } from "@/features/notifications/queryKeys";
import { useProjectActions } from "./useProjectActions";

it("refreshes the shared project and notification cache only after a successful update", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const keys = [
    projectQueryKeys.list(),
    projectQueryKeys.detail("a"),
    notificationQueryKeys.all,
  ];
  const other = projectQueryKeys.detail("b");
  for (const key of [...keys, other]) client.setQueryData(key, {});
  const update = vi
    .spyOn(projectApi, "updateModelProject")
    .mockRejectedValueOnce(new Error("update failed"))
    .mockResolvedValueOnce({ id: "a" } as ModelProject);
  const afterUpdate = vi.fn();
  const { result } = renderHook(() => useProjectActions({ afterUpdate }), {
    wrapper,
  });
  const input = {
    id: "a",
    payload: { name: "A", description: "", access_mode: "private" as const },
  };

  try {
    await act(async () => {
      await expect(result.current.update.mutateAsync(input)).rejects.toThrow(
        "update failed",
      );
    });
    for (const key of keys)
      expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    expect(afterUpdate).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.update.mutateAsync(input);
    });
    for (const key of keys)
      expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);
    expect(afterUpdate).toHaveBeenCalledTimes(1);
  } finally {
    update.mockRestore();
  }
});

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import * as api from "@/features/evolution/api/evolutionApi";
import { evolutionQueryKeys } from "@/features/evolution/queryKeys";
import type { ModelVersion } from "@/features/evolution/types";
import { useProjectVersions } from "./useProjectVersions";

afterEach(() => vi.restoreAllMocks());

it("retains pending versions across errors and isolates deletion by project", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const pending = {
    id: "v1",
    project_id: "a",
    deletion_requested: true,
  } as ModelVersion;
  const key = evolutionQueryKeys.snapshot(pending.id);
  client.setQueryData(key, pending);
  const list = vi
    .spyOn(api, "getProjectVersions")
    .mockImplementation((id) => Promise.resolve(id === "a" ? [pending] : []));
  const removed = vi.fn();
  const { result, rerender } = renderHook(
    (id) => useProjectVersions(id, removed),
    {
      initialProps: "a",
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await waitFor(() => expect(result.current.data).toEqual([pending]));
  rerender("b");
  await waitFor(() => expect(result.current.data).toEqual([]));
  expect(removed).not.toHaveBeenCalled();
  rerender("a");
  await waitFor(() => expect(result.current.isFetching).toBe(false));
  list.mockRejectedValueOnce(new Error("offline"));
  await act(async () => {
    await result.current.refetch();
  });
  expect(client.getQueryData(key)).toEqual(pending);
  expect(removed).not.toHaveBeenCalled();
  list.mockResolvedValue([]);
  await act(async () => {
    await result.current.refetch();
  });
  await waitFor(() => expect(removed).toHaveBeenCalledExactlyOnceWith(["v1"]));
  expect(client.getQueryData(key)).toBeUndefined();
});

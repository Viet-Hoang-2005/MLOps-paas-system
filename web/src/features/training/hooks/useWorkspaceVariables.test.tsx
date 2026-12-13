import type { PropsWithChildren } from "react";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import * as api from "@/features/training/api/workspaceApi";
import { trainingQueryKeys } from "@/features/training/queryKeys";
import type { TrainingWorkspace } from "@/features/training/workspaceTypes";
import { useWorkspaceVariables } from "./useWorkspaceVariables";
import { useWorkspaceWrites } from "./useWorkspaceWrites";

it("uses the revision saved by an earlier operation and keeps secret values out of cache", async () => {
  const client = new QueryClient();
  const base = {
    id: "workspace",
    revision: 1,
    status: "ready",
    environment: { old: "a" },
    secrets: [],
  } as unknown as TrainingWorkspace;
  const key = trainingQueryKeys.workspace(base.id);
  client.setQueryData(key, { ...base, revision: 2 });
  const set = vi
    .spyOn(api, "putWorkspaceSecret")
    .mockResolvedValue({ revision: 3 });
  const remove = vi
    .spyOn(api, "deleteWorkspaceSecret")
    .mockResolvedValue({ revision: 4 });
  const refresh = vi
    .fn()
    .mockImplementationOnce(() => {
      const next = {
        ...base,
        revision: 3,
        secrets: [{ name: "TOKEN", updated_at: "date" }],
      };
      client.setQueryData(key, next);
      return Promise.resolve(next);
    })
    .mockImplementationOnce(() => {
      const next = { ...base, revision: 4, secrets: [] };
      client.setQueryData(key, next);
      return Promise.resolve(next);
    });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(
    () => useWorkspaceVariables(base, false, useWorkspaceWrites(), refresh),
    { wrapper },
  );
  try {
    await act(async () => {
      await result.current.saveSecret("TOKEN", "secret text");
    });
    expect(set).toHaveBeenCalledWith(base.id, 2, "TOKEN", "secret text");
    expect(client.getMutationCache().getAll()).toEqual([]);
    expect(JSON.stringify(client.getQueryData(key))).not.toContain(
      "secret text",
    );
    await act(async () => {
      await result.current.removeSecret("TOKEN");
    });
    expect(remove).toHaveBeenCalledWith(base.id, 3, "TOKEN");
  } finally {
    vi.restoreAllMocks();
    client.clear();
  }
});

it("updates and deletes environment variables and blocks writes when read-only", async () => {
  const client = new QueryClient();
  const base = {
    id: "workspace",
    revision: 2,
    status: "ready",
    environment: { OLD_KEY: "1", KEEP: "2" },
    secrets: [],
  } as unknown as TrainingWorkspace;
  const key = trainingQueryKeys.workspace(base.id);
  client.setQueryData(key, base);
  const update = vi
    .spyOn(api, "updateTrainingWorkspace")
    .mockResolvedValueOnce({ ...base, revision: 3 })
    .mockResolvedValueOnce({ ...base, revision: 4 });
  const refresh = vi
    .fn()
    .mockImplementationOnce(() => {
      const next = {
        ...base,
        revision: 3,
        environment: { NEW_KEY: "9", KEEP: "2" },
      };
      client.setQueryData(key, next);
      return Promise.resolve(next);
    })
    .mockImplementationOnce(() => {
      const next = { ...base, revision: 4, environment: { KEEP: "2" } };
      client.setQueryData(key, next);
      return Promise.resolve(next);
    });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  const { result, rerender } = renderHook(
    ({ readOnly }) =>
      useWorkspaceVariables(base, readOnly, useWorkspaceWrites(), refresh),
    { wrapper, initialProps: { readOnly: false } },
  );

  try {
    await act(async () => {
      expect(await result.current.saveEnvironment("NEW_KEY", "9", "OLD_KEY")).toBe(
        true,
      );
      expect(await result.current.removeEnvironment("NEW_KEY")).toBe(true);
    });
    expect(update).toHaveBeenNthCalledWith(1, "workspace", 2, {
      environment: { KEEP: "2", NEW_KEY: "9" },
    });
    expect(update).toHaveBeenNthCalledWith(2, "workspace", 3, {
      environment: { KEEP: "2" },
    });

    rerender({ readOnly: true });
    await act(async () => {
      expect(await result.current.saveEnvironment("BLOCKED", "1", null)).toBe(
        false,
      );
    });
    expect(update).toHaveBeenCalledTimes(2);
  } finally {
    vi.restoreAllMocks();
    client.clear();
  }
});

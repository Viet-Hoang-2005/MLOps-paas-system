import type { PropsWithChildren } from "react";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AxiosError, AxiosHeaders } from "axios";
import { expect, it, vi } from "vitest";
import * as api from "@/features/training/api/workspaceApi";
import { trainingQueryKeys } from "@/features/training/queryKeys";
import type {
  TrainingWorkspace,
  WorkspaceEntry,
} from "@/features/training/workspaceTypes";
import { useWorkspaceDraft } from "./useWorkspaceDraft";
import { useWorkspaceWrites } from "./useWorkspaceWrites";

function createWrapper(client: QueryClient) {
  return ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

it("keeps edits made while a file write is in flight and chains revisions", async () => {
  const client = new QueryClient();
  const script: WorkspaceEntry = {
    id: "script",
    path: "train.py",
    kind: "script",
    size_bytes: 1,
  };
  const config: WorkspaceEntry = {
    id: "config",
    path: "settings.json",
    kind: "config",
    size_bytes: 1,
  };
  const workspace = {
    id: "ws",
    revision: 1,
    entries: [script, config],
  } as TrainingWorkspace;
  let complete!: (result: { entry: WorkspaceEntry; revision: number }) => void;
  const write = vi
    .spyOn(api, "saveWorkspaceEntry")
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    )
    .mockResolvedValueOnce({ entry: config, revision: 3 });
  const onRefresh = vi.fn(() => Promise.resolve({ ...workspace, revision: 3 }));
  const { result } = renderHook(
    () =>
      useWorkspaceDraft({
        workspace,
        onRefresh,
        write: useWorkspaceWrites(),
        externallyBusy: false,
        readOnly: false,
        onDirty: () => {},
        onBusy: () => {},
        onFileSaved: () => {},
      }),
    { wrapper: createWrapper(client) },
  );

  try {
    act(() =>
      result.current.setDirty({ "train.py": "first", "settings.json": "{}" }),
    );
    await act(async () => {
      const first = result.current.saveAll();
      result.current.setDirty((current) => ({
        ...current,
        "train.py": "newer",
      }));
      complete({ entry: script, revision: 2 });
      await expect(first).resolves.toBe(3);
    });
    expect(write).toHaveBeenNthCalledWith(
      2,
      "ws",
      2,
      { path: config.path, kind: "config", file: null },
      config.id,
      "{}",
    );
    expect(result.current.dirty).toEqual({ "train.py": "newer" });
  } finally {
    write.mockRestore();
    client.clear();
  }
});

it("keeps unsaved edits on transient mid-chain failure, uses cached revision, and requires reload on 409", async () => {
  const client = new QueryClient();
  const script: WorkspaceEntry = {
    id: "script",
    path: "train.py",
    kind: "script",
    size_bytes: 1,
  };
  const config: WorkspaceEntry = {
    id: "config",
    path: "settings.json",
    kind: "config",
    size_bytes: 1,
  };
  const workspace = {
    id: "ws",
    revision: 1,
    entries: [script, config],
  } as TrainingWorkspace;
  client.setQueryData(trainingQueryKeys.workspace("ws"), {
    ...workspace,
    revision: 2,
  });

  const conflictError = new AxiosError(
    "Conflict",
    "ERR_BAD_REQUEST",
    undefined,
    undefined,
    {
      status: 409,
      statusText: "Conflict",
      headers: new AxiosHeaders(),
      config: { headers: new AxiosHeaders() },
      data: {},
    },
  );
  const write = vi
    .spyOn(api, "saveWorkspaceEntry")
    .mockResolvedValueOnce({ entry: script, revision: 3 })
    .mockRejectedValueOnce(new Error("network timeout"))
    .mockRejectedValueOnce(conflictError);
  const onRefresh = vi.fn(() => Promise.resolve({ ...workspace, revision: 3 }));
  const { result } = renderHook(
    () =>
      useWorkspaceDraft({
        workspace,
        onRefresh,
        write: useWorkspaceWrites(),
        externallyBusy: false,
        readOnly: false,
        onDirty: () => {},
        onBusy: () => {},
        onFileSaved: () => {},
      }),
    { wrapper: createWrapper(client) },
  );

  try {
    act(() =>
      result.current.setDirty({ "train.py": "ok", "settings.json": "{}" }),
    );
    await act(async () => {
      await expect(result.current.saveAll()).rejects.toThrow("network timeout");
    });
    expect(write).toHaveBeenNthCalledWith(
      1,
      "ws",
      2,
      { path: script.path, kind: "script", file: null },
      script.id,
      "ok",
    );
    expect(result.current.dirty).toEqual({ "settings.json": "{}" });

    await act(async () => {
      await expect(result.current.saveAll()).rejects.toBe(conflictError);
    });
    expect(write).toHaveBeenNthCalledWith(
      3,
      "ws",
      3,
      { path: config.path, kind: "config", file: null },
      config.id,
      "{}",
    );
    await act(async () => {
      await expect(result.current.saveAll()).rejects.toThrow();
    });
    expect(write).toHaveBeenCalledTimes(3);
  } finally {
    write.mockRestore();
    client.clear();
  }
});

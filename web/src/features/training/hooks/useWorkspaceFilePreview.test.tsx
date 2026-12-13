import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import * as api from "@/features/training/api/trainingApi";
import * as outputApi from "@/features/training/api/trainingOutputApi";
import type { TrainingOutput } from "@/features/training/types";
import type { WorkspaceEntry } from "@/features/training/workspaceTypes";
import { useWorkspaceFilePreview } from "./useWorkspaceFilePreview";

it("ignores a snapshot response after changing to another Job with the same file path", async () => {
  let finish!: (content: string) => void;
  const get = vi
    .spyOn(api, "getRunFile")
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce("new job");
  const file: WorkspaceEntry = {
    id: "script",
    kind: "script",
    path: "train.py",
    size_bytes: 5,
  };
  const { result, rerender } = renderHook(
    ({ runId }) =>
      useWorkspaceFilePreview({
        scope: runId,
        runId,
        file,
        useSnapshotInput: true,
        sampledInput: false,
        selectedOutputNode: null,
      }),
    { initialProps: { runId: "first" } },
  );
  try {
    await act(async () => {
      rerender({ runId: "second" });
      await Promise.resolve();
    });
    await act(async () => {
      finish("old job");
      await Promise.resolve();
    });
    expect(result.current.contents).toEqual({ "second:train.py": "new job" });
  } finally {
    get.mockRestore();
  }
});

it("ignores a stale output preview response after switching to another output file", async () => {
  let resolveFirstUrl!: (url: string) => void;
  const download = vi
    .spyOn(outputApi, "downloadRunOutput")
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirstUrl = resolve;
        }),
    )
    .mockResolvedValueOnce("https://example.test/second.json");
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
    ok: true,
    text: () => Promise.resolve('{"second":true}'),
  } as Response);

  const baseOutput = {
    kind: "file" as const,
    s3_uri: "s3://bucket/out",
    checksum: "sha256:test",
    content_type: "application/json",
    created_at: "2026-01-01T00:00:00Z",
    metadata: { group: "metadata" },
  };
  const first: TrainingOutput = {
    ...baseOutput,
    id: "out-1",
    relative_path: "Metadata/first.json",
    size_bytes: 20,
  };
  const second: TrainingOutput = {
    ...baseOutput,
    id: "out-2",
    relative_path: "Metadata/second.json",
    size_bytes: 20,
  };

  const { result, rerender } = renderHook(
    ({ selectedOutputNode }) =>
      useWorkspaceFilePreview({
        scope: "job-1",
        runId: "job-1",
        useSnapshotInput: true,
        sampledInput: false,
        selectedOutputNode,
      }),
    { initialProps: { selectedOutputNode: first } },
  );

  try {
    await act(async () => {
      rerender({ selectedOutputNode: second });
      await Promise.resolve();
    });
    await act(async () => {
      resolveFirstUrl("https://example.test/first.json");
      await Promise.resolve();
    });
    expect(result.current.outputContents).toEqual({
      "job-1:out-2": '{"second":true}',
    });
  } finally {
    download.mockRestore();
    fetchSpy.mockRestore();
  }
});

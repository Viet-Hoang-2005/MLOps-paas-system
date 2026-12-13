import { act, renderHook } from "@testing-library/react";
import { AxiosError, AxiosHeaders } from "axios";
import { afterEach, expect, it, vi } from "vitest";
import type { TrainingWorkspace } from "@/features/training/workspaceTypes";
import type { TrainingJob } from "@/features/training/types";
import { useWorkspaceStart } from "./useWorkspaceStart";
import { useWorkspaceWrites } from "./useWorkspaceWrites";

vi.mock("react-i18next", () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});

afterEach(() => vi.useRealTimers());

function setup() {
  const editor = { current: { saveAll: vi.fn(() => Promise.resolve(5)) } };
  const refresh = vi.fn(() =>
    Promise.resolve({ status: "ready", revision: 5 } as TrainingWorkspace),
  );
  const update = vi.fn(() =>
    Promise.resolve({ revision: 6 } as TrainingWorkspace),
  );
  const run = vi.fn(() => Promise.resolve({ id: "job" } as TrainingJob));
  const onError = vi.fn();
  const initialized = { current: "draft" };
  const settings = { vcpu: 2 };
  const { result } = renderHook(() => {
    const write = useWorkspaceWrites();
    const start = useWorkspaceStart({
      editor,
      refresh,
      update,
      run,
      onError,
      initialized,
      settings,
      write,
      scope: "draft",
      enabled: true,
    });
    return { ...start, write };
  });
  return { result, editor, refresh, update, run, onError };
}

it("waits for an earlier write and submits only once with the saved revision", async () => {
  vi.useFakeTimers();
  const { result, editor, update, run } = setup();
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  void result.current.write(() => pending);
  await act(async () => {
    const first = result.current.start();
    const duplicate = result.current.start();
    expect(await duplicate).toBeUndefined();
    expect(editor.current.saveAll).not.toHaveBeenCalled();
    finish();
    await first;
    await vi.advanceTimersByTimeAsync(400);
  });
  expect(update).toHaveBeenCalledWith(5, { vcpu: 2 });
  expect(run).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledWith(6, expect.any(String));
});

it("does not start a run if saving the draft fails", async () => {
  const { result, editor, run, onError } = setup();
  const error = new Error("conflict");
  editor.current.saveAll.mockRejectedValueOnce(error);
  await act(async () => {
    await expect(result.current.start()).rejects.toBe(error);
  });
  expect(onError).toHaveBeenCalledWith(error);
  expect(run).not.toHaveBeenCalled();
});

it("does not submit settings or run when the Workspace changed during preparation", async () => {
  const { result, refresh, update, run } = setup();
  refresh.mockResolvedValueOnce({
    status: "ready",
    revision: 6,
  } as TrainingWorkspace);
  await act(async () => {
    await expect(result.current.start()).rejects.toThrow("studio.reload");
  });
  expect(update).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

it("reuses run_key across network retries, rotates after HTTP response error, and resets after success", async () => {
  const { result, run } = setup();
  const httpError = new AxiosError(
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
  run
    .mockRejectedValueOnce(new Error("network down"))
    .mockRejectedValueOnce(httpError)
    .mockResolvedValueOnce({ id: "job-1" } as TrainingJob)
    .mockResolvedValueOnce({ id: "job-2" } as TrainingJob);

  await act(async () => {
    await expect(result.current.start()).rejects.toThrow("network down");
    await expect(result.current.start()).rejects.toBe(httpError);
    await result.current.start();
    await result.current.start();
  });

  const keys = run.mock.calls.map((call) => (call as unknown[])[1] as string);
  expect(keys[0]).toBe(keys[1]);
  expect(keys[2]).not.toBe(keys[1]);
  expect(keys[3]).not.toBe(keys[2]);
});

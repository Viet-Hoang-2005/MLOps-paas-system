import i18n from "@/app/i18n/i18n";
import * as runtimeLogsApi from "@/shared/api/runtimeLogs";
import { useRuntimeLogStream } from "@/shared/hooks/useRuntimeLogStream";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

describe("useRuntimeLogStream Hook", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("should initialize with empty logs and idle status when disabled or no source", () => {
    const { result } = renderHook(() =>
      useRuntimeLogStream({ source: null, enabled: false }),
    );

    expect(result.current.logs).toEqual([]);
    expect(result.current.status).toBeNull();
    expect(result.current.isPolling).toBe(false);
  });

  it("should poll logs and accumulate batches incrementally", async () => {
    const mockLogs = vi
      .spyOn(runtimeLogsApi, "getRuntimeLogs")
      .mockResolvedValueOnce({
        logs: ["line 1", "line 2"],
        nextOffset: 2,
        nextCursor: "c1",
        status: "running",
        hasMore: true,
        error: "",
        logError: undefined,
      })
      .mockResolvedValueOnce({
        logs: ["line 3"],
        nextOffset: 3,
        nextCursor: "c2",
        status: "succeeded",
        hasMore: false,
        error: "",
        logError: undefined,
      });

    vi.useFakeTimers();

    const { result } = renderHook(() =>
      useRuntimeLogStream({
        source: { kind: "training", id: "job-1" },
        enabled: true,
        terminalStatuses: ["succeeded", "failed"],
        pollIntervalMs: 500,
      }),
    );

    // Let initial poll execute
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });

    expect(mockLogs).toHaveBeenCalledTimes(1);
    expect(result.current.logs).toEqual(["line 1", "line 2"]);
    expect(result.current.status).toBe("running");

    // Second poll after interval
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(mockLogs).toHaveBeenCalledTimes(2);
    expect(result.current.logs).toEqual(["line 1", "line 2", "line 3"]);
    expect(result.current.status).toBe("succeeded");

    vi.useRealTimers();
  });

  it("keeps the offset and cursor when the language changes", async () => {
    const source = { kind: "training", id: "job-1" } as const;
    const batch = { status: "running", hasMore: false, error: "" } as const;
    const getLogs = vi
      .spyOn(runtimeLogsApi, "getRuntimeLogs")
      .mockResolvedValueOnce({
        ...batch,
        logs: ["first"],
        nextOffset: 1,
        nextCursor: "c1",
      })
      .mockResolvedValueOnce({
        ...batch,
        logs: ["second"],
        nextOffset: 2,
        nextCursor: "c2",
      });
    const previousLanguage = i18n.language;
    vi.useFakeTimers();

    const { result, unmount } = renderHook(() =>
      useRuntimeLogStream({ source, pollIntervalMs: 500 }),
    );

    try {
      await act(async () => {});
      expect(result.current.logs).toEqual(["first"]);

      await act(async () => {
        await i18n.changeLanguage(previousLanguage === "vi" ? "en" : "vi");
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });

      expect(getLogs).toHaveBeenNthCalledWith(
        2,
        source,
        1,
        "c1",
        expect.any(AbortSignal),
      );
      expect(result.current.logs).toEqual(["first", "second"]);
    } finally {
      unmount();
      vi.useRealTimers();
      await i18n.changeLanguage(previousLanguage);
    }
  });
});

import { act, screen } from "@testing-library/react";
import { Link, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import { bundle, replay } from "@/features/experiments/fixtures";
import { replayApi } from "@/features/experiments/api/replayApi";
import ReplayPage from "./ReplayPage";

const client = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/shared/api/client", () => ({ apiClient: client }));

afterEach(() => {
  client.get.mockReset();
  client.post.mockReset();
  sessionStorage.clear();
});

function renderReplay() {
  return renderWithProviders(
    <>
      <Link to="/other">Other</Link>
      <Routes>
        <Route path="/:replayId" element={<ReplayPage />} />
      </Routes>
    </>,
    { initialEntries: ["/" + replay.id] },
  );
}

it("rejects a fallback catalog and mismatched project, session and creation responses", async () => {
  const signal = new AbortController().signal;
  client.get
    .mockResolvedValueOnce({ data: {} })
    .mockResolvedValue({ data: replay });
  await expect(replayApi.list(signal)).rejects.toThrow();
  await expect(replayApi.get("other", signal)).rejects.toThrow();
  await expect(replayApi.get(replay.id, signal, "other")).rejects.toThrow();
  client.post.mockResolvedValue({ data: { ...replay, bundle_id: "other" } });
  await expect(replayApi.command({ bundle, mode: "step" })).rejects.toThrow();
});

it("keeps creation retries scoped to the same inputs and rotates keys on success", async () => {
  client.post
    .mockRejectedValueOnce(new Error())
    .mockResolvedValue({ data: replay });
  await expect(replayApi.command({ bundle, mode: "step" })).rejects.toThrow();
  await expect(
    replayApi.command({ bundle, mode: "continuous" }),
  ).rejects.toThrow();
  await replayApi.command({ bundle, mode: "step" });
  await replayApi.command({ bundle, mode: "step" });
  const [first, other, retry, next] = client.post.mock.calls.map(
    ([, , config]) => config.headers["Idempotency-Key"],
  );
  expect(first).toBeTruthy();
  expect(first).toBe(retry);
  expect(first).not.toBe(other);
  expect(first).not.toBe(next);
});

it("discards late responses when moving between projects", async () => {
  let resolve!: (value: unknown) => void;
  client.get
    .mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    )
    .mockResolvedValue({
      data: {
        ...replay,
        id: "other",
        project_id: "other",
        project_name: "Other project",
      },
    });
  const { user } = renderReplay();
  await user.click(screen.getByRole("link", { name: "Other" }));
  expect(await screen.findByText("Other project")).toBeVisible();
  await act(async () => {
    resolve({ data: replay });
    await Promise.resolve();
  });
  expect(screen.queryByText(replay.project_name)).toBeNull();
  expect(screen.getByText("Other project")).toBeVisible();
  expect(client.get.mock.calls[0][1].signal.aborted).toBe(true);
});

it("polls active sessions only in the foreground and never regresses the cursor", async () => {
  vi.useFakeTimers();
  const visibility = vi.spyOn(document, "visibilityState", "get");
  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  client.get
    .mockResolvedValueOnce({ data: replay })
    .mockResolvedValueOnce({ data: { ...replay, version: 7, cursor: 1 } })
    .mockResolvedValue({
      data: {
        ...replay,
        version: 9,
        state: "completed",
        cursor: 12,
        allowed_actions: [],
      },
    });
  try {
    renderReplay();
    await advance(20);
    await advance(5000);
    expect(screen.getByText("3 of 12 windows complete")).toBeVisible();
    visibility.mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    await advance(10000);
    expect(client.get).toHaveBeenCalledTimes(2);
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    await advance(20);
    expect(screen.getByText("Completed")).toBeVisible();
    await advance(10000);
    expect(client.get).toHaveBeenCalledTimes(3);
  } finally {
    visibility.mockRestore();
    vi.useRealTimers();
  }
});

it("shows a failed session without inventing controls or unavailable links", async () => {
  client.get.mockResolvedValue({
    data: {
      ...replay,
      state: "failed",
      allowed_actions: ["unknown"],
      window_id: null,
      run_id: null,
      error: "Policy unavailable",
    },
  });
  renderReplay();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Policy unavailable",
  );
  expect(screen.queryByRole("button", { name: "Next window" })).toBeNull();
  expect(
    screen.queryByRole("link", { name: "Open maintenance run" }),
  ).toBeNull();
});

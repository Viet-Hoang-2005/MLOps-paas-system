import { act, screen, waitFor, within } from "@testing-library/react";
import { Link, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTestQueryClient,
  renderWithProviders,
} from "test/renderWithProviders";
import { ctApi, CtDisabledError } from "@/features/ct/api/ctApi";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { formatDateTime } from "@/shared/i18n/formatters";
import { toast } from "@/shared/lib/toastStore";
import type {
  CtOverview,
  LabelBudget,
  EvidenceWindow,
  LabelRequestDetail,
  MaintenanceRunDetail,
} from "@/features/ct/types";
import ContinuousTrainingPage from "./ContinuousTrainingPage";

vi.mock("@/features/ct/hooks/useCtWorkspaceQueries", () => ({
  useCtConfigurationAccess: () => ({ data: {} }),
  useRecipes: () => ({}),
}));
vi.mock("@/features/projects/components/ProjectPageSelect", () => ({
  ProjectPageSelect: () => (
    <Link to="/dashboard/projects/other/ct">Other project</Link>
  ),
}));

vi.mock("@/features/ct/api/ctApi", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/ct/api/ctApi")>();
  return {
    ...actual,
    ctApi: {
      overview: vi.fn(),
      budgets: vi.fn(),
      qualityHistory: vi.fn(),
      windows: vi.fn(),
      window: vi.fn(),
      requests: vi.fn(),
      request: vi.fn(),
      feedback: vi.fn(),
      cancel: vi.fn(),
      evaluatorToken: vi.fn(),
      runs: vi.fn(),
      run: vi.fn(),
      reset: vi.fn(),
    },
  };
});

const root = "/dashboard/projects/project/ct";
const when = "2025-01-01T00:30:00Z";
const overview: CtOverview = {
  configured: true,
  project_name: "Pilot project",
  episode_key: "run A",
  episode_keys: ["run A", "older"],
  episode_active: true,
  champion_id: "champion",
  champion_version: "7",
  mode: "replay",
  policy_version: 2,
  policy_checksum: "abc",
  deadline_at: when,
  updated_at: when,
  latest_window: { id: "evidence-id", ordinal: 12, status: "sealed" },
  latest_request: { id: "request-id", purpose: "verify", status: "pending" },
  latest_run: { id: "run-id", state: "applied" },
};
const budget: LabelBudget = {
  episode_key: "run A",
  unallocated: 4,
  total: { quota: 19, held: 1, used: 6, available: 12, ledger_used: 6 },
  pools: {
    verify: { quota: 10, held: 1, used: 4, available: 5, ledger_used: 4 },
    train: { quota: 5, held: 0, used: 2, available: 3, ledger_used: 2 },
    gate: { quota: 0, held: 0, used: 0, available: 0, ledger_used: 0 },
  },
};
const window: EvidenceWindow = {
  id: "evidence-id",
  ordinal: 12,
  champion_id: "champion-id",
  policy_version: 2,
  starts_at: "2025-01-01T00:00:00Z",
  ends_at: when,
  status: "sealed",
  sample_count: 500,
  reason: null,
  sealed_at: when,
  checksum: "window-checksum",
  estimator: { cbpe_error: 0.14, atc_error: 0.21 },
  drift: { status: "completed", has_drift: true, drift_score: 0.2 },
};
const request: LabelRequestDetail = {
  id: "request-id",
  window_id: window.id,
  purpose: "verify",
  status: "pending",
  round: 1,
  expires_at: "2099-01-01T00:00:00Z",
  items: [
    {
      id: "item-id",
      prediction_id: "prediction-id",
      sample_key: "sample-1",
      status: "reserved",
    },
  ],
};

function renderCt(search = "", language: "en" | "vi" = "en") {
  const queryClient = createTestQueryClient();
  queryClient.setQueryDefaults(ctQueryKeys.all, { retryDelay: 0 });
  return renderWithProviders(
    <>
      <Link to="/dashboard/projects/other/ct">Other project</Link>
      <Routes>
        <Route
          path="/dashboard/projects/:modelId/ct"
          element={<ContinuousTrainingPage />}
        />
      </Routes>
    </>,
    { initialEntries: [root + search], language, queryClient },
  );
}

beforeEach(() => {
  for (const method of Object.values(ctApi)) vi.mocked(method).mockReset();
  vi.mocked(ctApi.qualityHistory).mockResolvedValue({ results: [] });
});

describe("Continuous Training page", () => {
  it("loads the current overview, shows usage and opens the selected window", async () => {
    vi.mocked(ctApi.overview).mockResolvedValue(overview);
    vi.mocked(ctApi.budgets).mockResolvedValue({
      configured: true,
      results: [budget],
    });
    vi.mocked(ctApi.window).mockResolvedValue({
      ...window,
      late_count: 0,
      decisions: [],
    });
    const { user } = renderCt();
    expect(screen.getByRole("status")).toBeVisible();
    expect(await screen.findByText("Not allocated")).toBeVisible();
    expect(
      screen.getByRole("meter", { name: "Verification" }),
    ).toHaveAttribute("aria-valuenow", "5");
    expect(screen.getAllByText("50%").length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByRole("img", { name: /Quota allocation/ }),
    ).toHaveAccessibleName(/Verification\s*53%.*Training\s*26%.*Evaluation Gate\s*0%/);
    expect(
      screen.getByRole("columnheader", { name: "Pool" }),
    ).toBeVisible();
    expect(
      screen.getByRole("columnheader", { name: "Usage" }),
    ).toBeVisible();
    expect(screen.getByText("Live Continuous Training")).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Quality timeline" }),
    ).toBeVisible();
    expect(ctApi.qualityHistory).toHaveBeenCalledWith(
      "project",
      1,
      expect.any(AbortSignal),
      "run A",
    );
    expect(screen.getByRole("link", { name: /Label request/ })).toHaveAttribute(
      "href",
      expect.stringContaining("id=request-id"),
    );
    expect(
      screen.getByRole("link", { name: /Maintenance run/ }),
    ).toHaveAttribute("href", expect.stringContaining("id=run-id"));
    const link = screen.getByRole("link", { name: /Window 12/ });
    expect(link).toHaveAttribute(
      "href",
      expect.stringContaining("episode_key=run+A"),
    );
    await user.click(link);
    expect(await screen.findByText("window-checksum")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByText("Live Continuous Training")).toBeVisible();
    expect(ctApi.overview).toHaveBeenLastCalledWith(
      "project",
      "run A",
      expect.any(AbortSignal),
    );
  });

  it("refreshes the run link and budget while the overview episode is active", async () => {
    vi.useFakeTimers();
    vi.mocked(ctApi.overview)
      .mockResolvedValueOnce({ ...overview, latest_run: null })
      .mockResolvedValue({ ...overview, episode_active: false });
    vi.mocked(ctApi.budgets).mockResolvedValue({
      configured: true,
      results: [budget],
    });
    try {
      renderCt();
      await act(async () => vi.advanceTimersByTimeAsync(20));
      expect(
        screen.queryByRole("link", { name: "Maintenance run" }),
      ).toBeNull();
      await act(async () => vi.advanceTimersByTimeAsync(5_000));
      expect(
        screen.getByRole("link", { name: "Maintenance run" }),
      ).toBeVisible();
      await act(async () => vi.advanceTimersByTimeAsync(10_000));
      expect(ctApi.overview).toHaveBeenCalledTimes(2);
      expect(ctApi.budgets).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never shows the previous project's budget during a project switch", async () => {
    vi.mocked(ctApi.overview)
      .mockResolvedValueOnce(overview)
      .mockReturnValue(new Promise(() => {}));
    vi.mocked(ctApi.budgets).mockResolvedValue({
      configured: true,
      results: [budget],
    });
    const { user } = renderCt();
    await screen.findByText("Not allocated");
    await user.click(
      screen.getAllByRole("link", { name: "Other project" })[0],
    );
    expect(ctApi.overview).toHaveBeenLastCalledWith(
      "other",
      undefined,
      expect.any(AbortSignal),
    );
    expect(screen.queryByText("Pilot project")).toBeNull();
    expect(screen.queryByText("Not allocated")).toBeNull();
    expect(screen.getByRole("status")).toBeVisible();
  });

  it("switches episodes and clears old links and budget when data is empty", async () => {
    vi.mocked(ctApi.overview)
      .mockResolvedValueOnce(overview)
      .mockResolvedValue({
        ...overview,
        episode_key: "older",
        latest_window: null,
        latest_run: null,
        latest_request: null,
      });
    vi.mocked(ctApi.budgets)
      .mockResolvedValueOnce({ configured: true, results: [budget] })
      .mockResolvedValue({ configured: true, results: [] });
    const { user } = renderCt("?tab=overview");
    await screen.findByText("Not allocated");
    await user.click(screen.getByRole("combobox", { name: "Episode" }));
    await user.click(await screen.findByRole("option", { name: "older" }));
    expect(await screen.findByText("No label budget recorded")).toBeVisible();
    expect(screen.getByText("No evidence windows")).toBeVisible();
    expect(screen.queryByText("Not allocated")).toBeNull();
    expect(ctApi.budgets).toHaveBeenLastCalledWith(
      "project",
      "older",
      expect.any(AbortSignal),
    );
  });

  it("explains when CT is enabled but has no configuration", async () => {
    vi.mocked(ctApi.overview).mockResolvedValue({ configured: false });
    renderCt();
    expect(
      await screen.findByText("Continuous Training is not configured"),
    ).toBeVisible();
    expect(ctApi.budgets).not.toHaveBeenCalled();
  });

  it("offers retry after a network error", async () => {
    vi.mocked(ctApi.overview).mockRejectedValue(new Error("Offline"));
    const { user } = renderCt();
    expect(
      await screen.findByText("Could not load Continuous Training data"),
    ).toBeVisible();
    vi.mocked(ctApi.overview).mockResolvedValue({ configured: false });
    await user.click(screen.getByRole("button", { name: /Retry/ }));
    expect(
      await screen.findByText("Continuous Training is not configured"),
    ).toBeVisible();
  });

  it.each(["total", "verify"] as const)(
    "warns about %s overuse and unreconciled ledger units",
    async (pool) => {
      const over = {
        quota: 1,
        held: 1,
        used: 1,
        available: -1,
        ledger_used: 0,
      };
      const row =
        pool === "total"
          ? { ...budget, total: over }
          : { ...budget, pools: { ...budget.pools, verify: over } };
      vi.mocked(ctApi.overview).mockResolvedValue(overview);
      vi.mocked(ctApi.budgets).mockResolvedValue({
        configured: true,
        results: [row],
      });
      renderCt();
      expect(await screen.findByText("Label budget exceeded")).toBeVisible();
      expect(
        screen.getByText("Label counts differ from the ledger"),
      ).toBeVisible();
    },
  );

  it("keeps episode, request status and page on detail back", async () => {
    vi.mocked(ctApi.requests).mockResolvedValue({
      count: 32,
      results: [{ ...request, requested_count: 1 }],
    });
    vi.mocked(ctApi.request).mockResolvedValue(request);
    const { user } = renderCt(
      "?tab=labels&episode_key=older&status=all&page=2",
    );
    await user.click(await screen.findByRole("link", { name: /Verification/ }));
    await screen.findByText("prediction-id");
    await user.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByRole("link", { name: /Verification/ });
    expect(ctApi.requests).toHaveBeenLastCalledWith(
      "project",
      2,
      "all",
      expect.any(AbortSignal),
      "older",
    );
  });

  it("opens decision history and refreshes the cached list on return", async () => {
    vi.mocked(ctApi.windows).mockResolvedValue({
      results: [window, { ...window, policy_version: 1, id: "older-window" }],
      count: 2,
    });
    vi.mocked(ctApi.window).mockResolvedValue({
      ...window,
      late_count: 5,
      decisions: [
        {
          id: "decision-id",
          action: "request_labels",
          reason: "round_one",
          labels: { verify: 0, train: 0, gate: 0 },
          decided_at: when,
        },
        {
          id: "second-round",
          action: "request_labels",
          reason: "round_two",
          labels: { verify: 96, train: 0, gate: 0 },
          decided_at: when,
        },
        {
          id: "hold",
          action: "hold",
          reason: "inconclusive",
          labels: { verify: 224, train: 0, gate: 0 },
          decided_at: when,
        },
      ],
    });
    const { user, queryClient } = renderCt("?tab=windows");
    const entry = await screen.findByRole("link", {
      name: "Window 12 · Policy 2",
    });
    expect(
      screen.getByRole("link", { name: "Window 12 · Policy 1" }),
    ).toHaveAttribute("href", root + "?id=older-window");
    expect(screen.getAllByText("Drift detected")).toHaveLength(2);
    await user.click(entry);
    expect(await screen.findByText("window-checksum")).toBeVisible();
    expect(screen.getByText("Late predictions")).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Decision history" }),
    ).toBeVisible();
    expect(screen.getByText("First round of verification")).toBeVisible();
    expect(screen.getByText("Second round of verification")).toBeVisible();
    expect(screen.getByText(/whether the error rate increased/)).toBeVisible();
    expect(screen.getByText("0.2")).toBeVisible();
    queryClient.setDefaultOptions({ queries: { staleTime: 300_000 } });
    queryClient.setQueryData(ctQueryKeys.windows("project", 1), {
      results: [window],
      count: 1,
    });
    vi.mocked(ctApi.windows).mockResolvedValue({
      results: [{ ...window, status: "decided" }],
      count: 1,
    });
    const operations = screen.getByRole("button", { name: "Operations" });
    operations.focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Decided")).toBeVisible();
    expect(operations).toHaveFocus();
  });

  it("shows the localized disabled state for a disabled CT endpoint", async () => {
    vi.mocked(ctApi.overview).mockRejectedValue(new CtDisabledError());
    renderCt("", "vi");
    expect(
      await screen.findByRole("heading", {
        name: "Huấn luyện liên tục chưa khả dụng",
      }),
    ).toBeVisible();
    expect(ctApi.overview).toHaveBeenCalledTimes(1);
  });

  it("keeps pagination available when the list total is unknown", async () => {
    vi.mocked(ctApi.windows).mockResolvedValue({ results: [window] });
    const { user } = renderCt("?tab=windows");
    await user.click(await screen.findByRole("button", { name: "Next" }));
    expect(ctApi.windows).toHaveBeenLastCalledWith(
      "project",
      2,
      expect.any(AbortSignal),
      undefined,
    );
  });

  it("explains why verification is unavailable after a policy change", async () => {
    vi.mocked(ctApi.window).mockResolvedValue({
      ...window,
      late_count: 0,
      decisions: [
        {
          id: "hold",
          action: "hold",
          reason: "verify_budget_or_pool_exhausted",
          labels: { verify: 0, train: 0, gate: 0 },
          decided_at: when,
        },
      ],
    });
    renderCt("?id=evidence-id", "vi");
    expect(await screen.findByText(/Đã hết hạn mức xác minh/)).toBeVisible();
  });

  it("clears the status and page when opening all requests from a filtered empty list", async () => {
    vi.mocked(ctApi.requests)
      .mockResolvedValueOnce({ count: 0, results: [] })
      .mockResolvedValue({
        count: 1,
        results: [{ ...request, requested_count: 1 }],
      });
    const { user } = renderCt("?tab=labels&status=expired&page=2");
    await user.click(
      await screen.findByRole("button", { name: "Show all requests" }),
    );
    expect(
      await screen.findByRole("link", { name: /Verification.*request-id/ }),
    ).toHaveAttribute("href", root + "?tab=labels&id=request-id");
    expect(ctApi.requests).toHaveBeenLastCalledWith(
      "project",
      1,
      "all",
      expect.any(AbortSignal),
      undefined,
    );
  });

  it("shows matching sample and prediction IDs once for a fulfilled request", async () => {
    vi.mocked(ctApi.request).mockResolvedValue({
      ...request,
      status: "fulfilled",
      items: [
        { ...request.items[0], prediction_id: "sample-1", status: "revealed" },
      ],
    });
    renderCt("?tab=labels&id=request-id");
    expect(await screen.findByText("Sample key / Prediction ID")).toBeVisible();
    expect(screen.getAllByText("sample-1")).toHaveLength(1);
    expect(screen.queryByText("Actions")).not.toBeInTheDocument();
  });

  it("disables actions when the deadline passes before the pending status updates", async () => {
    vi.mocked(ctApi.request).mockResolvedValue({
      ...request,
      expires_at: when,
    });
    renderCt("?tab=labels&id=request-id");
    expect(await screen.findByText("Pending")).toBeVisible();
    expect(screen.getByText("prediction-id")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Issue evaluator token" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Label sample sample-1" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Cancel request" }),
    ).toBeDisabled();
  });

  it.each(["fulfilled", "expired"] as const)(
    "hides token issuance for a %s request",
    async (status) => {
      vi.mocked(ctApi.request).mockResolvedValue({
        ...request,
        status,
        expires_at: when,
      });
      renderCt("?tab=labels&id=request-id");
      expect(await screen.findByText("sample-1")).toBeVisible();
      expect(
        screen.queryByRole("button", { name: "Issue evaluator token" }),
      ).not.toBeInTheDocument();
    },
  );

  it("reports the actual status if the request expires during cancellation", async () => {
    const expired = { ...request, status: "expired" as const };
    vi.mocked(ctApi.request)
      .mockResolvedValueOnce(request)
      .mockResolvedValue(expired);
    vi.mocked(ctApi.cancel).mockResolvedValue(expired);
    const warning = vi.spyOn(toast, "warning");
    const { user, queryClient } = renderCt("?tab=labels&id=request-id");
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await user.click(
      await screen.findByRole("button", { name: "Cancel request" }),
    );
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Cancel request",
      }),
    );
    await waitFor(() => expect(warning).toHaveBeenCalledWith("Expired"));
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ctQueryKeys.project("project"),
    });
    warning.mockRestore();
  });

  it("reuses the idempotency key after a failed feedback submission", async () => {
    vi.mocked(ctApi.request).mockResolvedValue(request);
    vi.mocked(ctApi.feedback)
      .mockRejectedValueOnce(new Error("Connection interrupted"))
      .mockResolvedValueOnce({
        id: "feedback-id",
        item_id: "item-id",
        status: "revealed",
      });
    const { user, queryClient } = renderCt("?tab=labels&id=request-id");
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await user.click(
      await screen.findByRole("button", { name: "Label sample sample-1" }),
    );
    await user.click(screen.getByRole("combobox", { name: "True label" }));
    await user.click(await screen.findByRole("option", { name: "1" }));
    const submit = screen.getByRole("button", { name: "Submit label" });
    await user.click(submit);
    expect(await screen.findByText("Connection interrupted")).toBeVisible();
    vi.mocked(ctApi.request).mockResolvedValue({
      ...request,
      status: "fulfilled",
      items: [{ ...request.items[0], status: "revealed" }],
    });
    await user.click(submit);
    expect(await screen.findByText("Label submitted")).toBeVisible();
    expect(ctApi.feedback).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ctQueryKeys.project("project"),
    });
    const [first, second] = vi.mocked(ctApi.feedback).mock.calls;
    expect(first.slice(0, 4)).toEqual([
      "project",
      request.id,
      request.items[0].id,
      "1",
    ]);
    expect(first[4]).toBeTruthy();
    expect(second).toEqual(first);
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("discards evaluator tokens when the dialog closes", async () => {
    vi.mocked(ctApi.request).mockResolvedValue(request);
    vi.mocked(ctApi.evaluatorToken).mockResolvedValue({
      token: "temporary-evaluator-token",
      expires_at: when,
    });
    const { user, queryClient } = renderCt("?tab=labels&id=request-id");
    await user.click(
      await screen.findByRole("button", { name: "Issue evaluator token" }),
    );
    const dialog = screen.getByRole("dialog", { name: "Evaluator token" });
    await user.click(
      within(dialog).getByRole("button", { name: "Issue evaluator token" }),
    );
    expect(
      await within(dialog).findByText("temporary-evaluator-token"),
    ).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "Copy" })).toBeEnabled();
    expect(queryClient.getMutationCache().getAll()).toHaveLength(0);
    expect(
      JSON.stringify(
        queryClient
          .getQueryCache()
          .getAll()
          .map((query) => query.state.data),
      ),
    ).not.toContain("temporary-evaluator-token");
    await user.keyboard("{Escape}");
    expect(
      screen.queryByText("temporary-evaluator-token"),
    ).not.toBeInTheDocument();
  });

  const run = {
    id: "run-id",
    state: "failed",
    reason: "minimum_primary_improvement",
    decision_id: "decision-id",
    window_id: window.id,
    created_at: when,
    completed_at: when,
    cutover_at: null,
    training_job_id: null,
    build_id: "build-id",
    candidate_id: "candidate-id",
    deployment_id: "deployment-id",
    previous_deployment_id: null,
    expected_deployment_id: null,
    expected_champion_id: "champion-id",
    dataset_snapshot_id: "snapshot-id",
    steps: [
      {
        public_id: "step-id",
        step: "gate",
        attempt_number: 1,
        status: "succeeded",
        started_at: when,
        completed_at: when,
      },
    ],
    gate: {
      id: "gate-id",
      status: "fail",
      reason: "minimum_primary_improvement",
      metric: "balanced_accuracy",
      candidate: 0.5203571428571429,
      champion: 0.5221428571428571,
      margin: 0.01,
      historical: {
        candidate: { primary: 0.5949726209276665 },
        champion: { primary: 0.5966960731350109 },
      },
      checksum: "gate-checksum",
    },
  } satisfies MaintenanceRunDetail;

  it("finds a new run after terminal rows, pauses while hidden and stops after the episode", async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, "visibilityState", "get");
    const advance = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    const active = { episode_active: true, results: [run] };
    const next = {
      ...active,
      results: [{ ...run, id: "new", state: "running" as const }, run],
    };
    vi.mocked(ctApi.runs)
      .mockResolvedValueOnce(active)
      .mockResolvedValueOnce(next)
      .mockResolvedValue({ ...next, episode_active: false });
    try {
      renderCt("?tab=runs&episode_key=demo");
      await advance(20);
      expect(screen.getByText("Failed")).toBeVisible();
      await advance(5_000);
      expect(screen.getByText("Running")).toBeVisible();
      expect(ctApi.runs).toHaveBeenCalledWith(
        "project",
        1,
        expect.any(AbortSignal),
        "demo",
      );
      visibility.mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
      await advance(10_000);
      expect(ctApi.runs).toHaveBeenCalledTimes(2);
      visibility.mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
      await advance(20);
      expect(ctApi.runs).toHaveBeenCalledTimes(3);
      await advance(10_000);
      expect(ctApi.runs).toHaveBeenCalledTimes(3);
    } finally {
      visibility.mockRestore();
      vi.useRealTimers();
    }
  });

  it("polls terminal windows until CT is disabled even with cached rows", async () => {
    vi.useFakeTimers();
    const active = {
      episode_active: true,
      results: [{ ...window, status: "decided" as const }],
    };
    vi.mocked(ctApi.windows)
      .mockResolvedValueOnce(active)
      .mockRejectedValue(new CtDisabledError());
    try {
      renderCt("?tab=windows");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_100);
      });
      expect(ctApi.windows).toHaveBeenCalledTimes(2);
      expect(
        screen.getByText("Continuous Training is unavailable"),
      ).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the gate verdict independently from the evaluator step status", async () => {
    vi.mocked(ctApi.run).mockResolvedValue(run);
    const { i18n, user } = renderCt("?tab=runs&id=run-id");
    const progress = await screen.findByRole("list", { name: "Progress" });
    expect(within(progress).getByText("Failed")).toBeVisible();
    expect(within(progress).queryByText("Pending")).not.toBeInTheDocument();
    expect(
      within(progress).getByText("Cutover").parentElement,
    ).toHaveTextContent("Skipped");
    expect(screen.getByText("Succeeded")).toBeVisible();
    expect(screen.getByText("0.520357")).toBeVisible();
    expect(screen.getByText("0.522143")).toBeVisible();
    expect(screen.getByText("0.594973")).toBeVisible();
    expect(screen.getByText("0.596696")).toBeVisible();
    expect(screen.getByText(/at least 0\.01/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Related records" }));
    expect(screen.getByRole("link", { name: "deployment-id" })).toHaveAttribute(
      "href",
      "/dashboard/deployment/run/project/build-id?deploymentId=deployment-id",
    );
    await act(async () => {
      await i18n.changeLanguage("vi");
    });
    expect(screen.getByText(/ít nhất 0,01/)).toBeVisible();
    expect(screen.getByText("0,520357")).toBeVisible();
    expect(screen.getByText("Thất bại")).toBeVisible();
    expect(within(progress).getByText("Không đạt")).toBeVisible();
  });

  it("explains a rollback separately from the passed evaluation gate", async () => {
    vi.mocked(ctApi.run).mockResolvedValue({
      ...run,
      state: "rolled_back",
      reason: "candidate_health_timeout",
      gate: { ...run.gate, status: "pass", reason: "gate_passed" },
    });
    renderCt("?tab=runs&id=run-id", "vi");
    const progress = await screen.findByRole("list");
    expect(
      within(progress).getByText("Đã khôi phục phiên bản trước"),
    ).toBeVisible();
    expect(within(progress).getByText("Đạt")).toBeVisible();
    expect(screen.getByText(/chuyển về bản triển khai trước/)).toBeVisible();
  });

  it("uses the gate and cutover times instead of the later baseline and verification times", async () => {
    const cutover = "2025-01-01T00:32:00Z";
    const completed = "2025-01-01T00:42:00Z";
    const gate = run.steps[0];
    const applied: MaintenanceRunDetail = {
      ...run,
      state: "applied",
      reason: "",
      cutover_at: cutover,
      completed_at: completed,
      gate: {
        ...run.gate,
        status: "pass",
        reason: "gate_passed",
        candidate: 0.55,
      },
      steps: [
        gate,
        {
          ...gate,
          public_id: "baseline",
          step: "baseline",
          completed_at: "2025-01-01T00:31:00Z",
        },
        {
          ...gate,
          public_id: "update",
          step: "update",
          started_at: null,
          completed_at: cutover,
        },
        {
          ...gate,
          public_id: "verify",
          step: "verify_runtime",
          started_at: cutover,
          completed_at: completed,
        },
      ],
    };
    vi.mocked(ctApi.run).mockResolvedValue({
      ...applied,
      state: "verifying_cutover",
      completed_at: null,
      steps: applied.steps.map((step) =>
        step.step === "verify_runtime"
          ? {
              ...step,
              status: "running",
              started_at: "2025-01-01T00:33:00Z",
              completed_at: null,
            }
          : step,
      ),
    });
    const { queryClient } = renderCt("?tab=runs&id=run-id");
    const progress = within(
      await screen.findByRole("list", { name: "Progress" }),
    );
    expect(
      progress.getByText("Verifying cutover").parentElement,
    ).toHaveTextContent(formatDateTime(cutover, "en"));
    act(() => {
      queryClient.setQueryData(ctQueryKeys.run("project", "run-id"), applied);
    });
    expect(await screen.findByText("Applied")).toBeVisible();
    expect(progress.getByText("Gate").parentElement).toHaveTextContent(
      formatDateTime(when, "en"),
    );
    expect(progress.getByText("Passed")).toBeVisible();
    expect(progress.getByText("Cutover").parentElement).toHaveTextContent(
      formatDateTime(cutover, "en"),
    );
    expect(
      screen.getByRole("row", { name: /Verify cutover/ }),
    ).toHaveTextContent(formatDateTime(completed, "en"));
    expect(screen.getByText(/passed the historical checks/)).toBeVisible();
  });

  it("deletes CT configuration and history from the Danger Zone tab", async () => {
    vi.mocked(ctApi.overview).mockResolvedValue({ configured: false });
    vi.mocked(ctApi.reset).mockResolvedValue({ deleted: true });
    const { user } = renderCt("?tab=overview");

    await user.click(await screen.findByRole("button", { name: "Danger Zone" }));
    expect(
      await screen.findByText("Delete Continuous Training configuration and history"),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Delete CT data" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Delete Continuous Training data?")).toBeVisible();

    await user.click(within(dialog).getByRole("button", { name: "Delete CT data" }));
    await waitFor(() => {
      expect(ctApi.reset).toHaveBeenCalledWith("project");
    });
  });
});

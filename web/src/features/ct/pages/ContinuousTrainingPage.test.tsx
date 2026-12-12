import { act, screen, waitFor, within } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import { ctApi, CtDisabledError } from "@/features/ct/api/ctApi";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { formatDateTime } from "@/shared/i18n/formatters";
import { toast } from "@/shared/lib/toastStore";
import type {
  EvidenceWindow,
  LabelRequestDetail,
  MaintenanceRunDetail,
} from "@/features/ct/types";
import ContinuousTrainingPage from "./ContinuousTrainingPage";

vi.mock("@/features/projects/components/ProjectPageSelect", () => ({
  ProjectPageSelect: () => null,
}));

vi.mock("@/features/ct/api/ctApi", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/ct/api/ctApi")>();
  return {
    ...actual,
    ctApi: {
      windows: vi.fn(),
      window: vi.fn(),
      requests: vi.fn(),
      request: vi.fn(),
      feedback: vi.fn(),
      cancel: vi.fn(),
      evaluatorToken: vi.fn(),
      runs: vi.fn(),
      run: vi.fn(),
    },
  };
});

const root = "/dashboard/projects/project/ct";
const when = "2025-01-01T00:30:00Z";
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
  return renderWithProviders(
    <Routes>
      <Route
        path="/dashboard/projects/:modelId/ct"
        element={<ContinuousTrainingPage />}
      />
    </Routes>,
    { initialEntries: [root + search], language },
  );
}

beforeEach(() => {
  for (const method of Object.values(ctApi)) vi.mocked(method).mockReset();
});

describe("Continuous Training page", () => {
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
    const { user, queryClient } = renderCt();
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
    const windows = screen.getByRole("button", { name: "Evidence windows" });
    windows.focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Decided")).toBeVisible();
    expect(windows).toHaveFocus();
  });

  it("shows the localized disabled state for a disabled CT endpoint", async () => {
    vi.mocked(ctApi.windows).mockRejectedValue(new CtDisabledError());
    renderCt("", "vi");
    expect(
      await screen.findByRole("heading", {
        name: "Huấn luyện liên tục chưa khả dụng",
      }),
    ).toBeVisible();
    expect(ctApi.windows).toHaveBeenCalledTimes(1);
  });

  it("keeps pagination available when the list total is unknown", async () => {
    vi.mocked(ctApi.windows).mockResolvedValue({ results: [window] });
    const { user } = renderCt();
    await user.click(await screen.findByRole("button", { name: "Next" }));
    expect(ctApi.windows).toHaveBeenLastCalledWith(
      "project",
      2,
      expect.any(AbortSignal),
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
    ).toHaveAttribute("href", root + "?tab=labels&status=all&id=request-id");
    expect(ctApi.requests).toHaveBeenLastCalledWith(
      "project",
      1,
      "all",
      expect.any(AbortSignal),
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
    const { user } = renderCt("?tab=labels&id=request-id");
    await user.click(
      await screen.findByRole("button", { name: "Cancel request" }),
    );
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Cancel request",
      }),
    );
    await waitFor(() => expect(warning).toHaveBeenCalledWith("Expired"));
    warning.mockRestore();
  });

  it("reuses the idempotency key after a failed feedback submission", async () => {
    vi.mocked(ctApi.request)
      .mockResolvedValueOnce(request)
      .mockResolvedValue({
        ...request,
        status: "fulfilled",
        items: [{ ...request.items[0], status: "revealed" }],
      });
    vi.mocked(ctApi.feedback)
      .mockRejectedValueOnce(new Error("Connection interrupted"))
      .mockResolvedValueOnce({
        id: "feedback-id",
        item_id: "item-id",
        status: "revealed",
      });
    const { user } = renderCt("?tab=labels&id=request-id");
    await user.click(
      await screen.findByRole("button", { name: "Label sample sample-1" }),
    );
    await user.click(screen.getByRole("combobox", { name: "True label" }));
    await user.click(await screen.findByRole("option", { name: "1" }));
    const submit = screen.getByRole("button", { name: "Submit label" });
    await user.click(submit);
    expect(await screen.findByText("Connection interrupted")).toBeVisible();
    await user.click(submit);
    expect(await screen.findByText("Label submitted")).toBeVisible();
    expect(ctApi.feedback).toHaveBeenCalledTimes(2);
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

  it("shows the gate verdict independently from the evaluator step status", async () => {
    vi.mocked(ctApi.run).mockResolvedValue(run);
    const { i18n } = renderCt("?tab=runs&id=run-id");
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
});

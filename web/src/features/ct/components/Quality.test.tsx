import { act, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import { ctApi } from "@/features/ct/api/ctApi";
import type { QualityPoint, WindowDecision } from "@/features/ct/types";
import { DecisionEvidence, QualityTimeline } from "./Quality";

const when = "2026-12-11T01:00:00Z";
const decision: WindowDecision = {
  id: "hold",
  action: "hold",
  reason: "confirmed_harm",
  decided_at: when,
  labels: { verify: 80, train: 0, gate: 0 },
  evidence: {
    recorded: true,
    triggers: ["audit", "cbpe"],
    round: 2,
    sample_count: 80,
    positive_labels: 19,
    observed_error: 0.25,
    interval: [0.041, 0.22],
    delta_harm: 0.03,
    min_positive_labels: 10,
    disagreement: 0.04,
    tau_disagree: 0.05,
  },
};
const point: QualityPoint = {
  id: "first",
  ordinal: 1,
  episode_key: "demo",
  policy_version: 1,
  policy_checksum: "checksum",
  champion_id: "old",
  starts_at: when,
  ends_at: when,
  reference_error: 0.1,
  cbpe_error: 0.21,
  atc_error: 0,
  observed_error: 0.25,
  labels_observed: 80,
  has_drift: true,
  drift_score: 0.4,
  events: [
    {
      kind: "label_request",
      at: when,
      request_id: "request",
      purpose: "verify",
    },
    { kind: "gate", at: when, run_id: "run", status: "pass" },
  ],
};
afterEach(() => vi.restoreAllMocks());

it("explains recorded harm, collection and retraining without inferring missing decisions", async () => {
  const { i18n } = renderWithProviders(
    <DecisionEvidence
      decisions={[
        decision,
        {
          ...decision,
          id: "collect",
          reason: "collecting_train_and_gate_labels",
        },
        {
          ...decision,
          id: "train",
          action: "retrain",
          reason: "label_requirements_met",
          labels: { verify: 80, train: 60, gate: 40 },
        },
        {
          ...decision,
          id: "legacy",
          reason: "invalid_evidence",
          evidence: { recorded: false },
        },
      ]}
    />,
  );
  expect(screen.getByText(/confirmed a higher/)).toBeVisible();
  expect(screen.getByText(/Collecting training/)).toBeVisible();
  expect(screen.getByText("Retrain")).toBeVisible();
  expect(screen.getByText("Not recorded")).toBeVisible();
  expect(screen.getAllByText(/4.1%.*22%/)[0]).toBeVisible();
  expect(screen.getAllByText(/Periodic audit.*CBPE/)[0]).toBeVisible();
  expect(screen.getAllByText("3%")[0]).toBeVisible();
  await act(async () => {
    await i18n.changeLanguage("vi");
  });
  expect(screen.getByText("Chưa ghi nhận")).toBeVisible();
  expect(screen.getAllByText(/4,1%.*22%/)[0]).toBeVisible();
});

it("breaks lines across gaps and policy changes and links the same records from the table", async () => {
  const gap = {
    ...point,
    id: "second",
    ordinal: 2,
    observed_error: null,
    labels_observed: 0,
    events: [],
  };
  vi.spyOn(ctApi, "qualityHistory").mockResolvedValue({
    episode_active: false,
    results: [
      point,
      gap,
      { ...point, ordinal: 3, id: "third", events: [] },
      {
        ...point,
        id: "fourth",
        champion_id: "new",
        policy_version: 2,
        events: [],
      },
    ],
  });
  const { user, container } = renderWithProviders(
    <QualityTimeline projectId="project" episodeKey="demo" />,
  );
  // Default view is Chart with legend and policy-change marker
  expect(await screen.findByText("Policy or champion change")).toBeVisible();
  expect(container.querySelector("svg")).toBeInTheDocument();
  // Switch to Table view to inspect rows and links
  await user.click(screen.getByRole("tab", { name: "Table" }));
  const table = within(await screen.findByRole("table"));
  expect(
    table.getByRole("link", { name: /Window 1 .* Policy 1/ }),
  ).toHaveAttribute("href", "/?episode_key=demo&id=first&from=overview");
  expect(table.getByRole("link", { name: /Gate/ })).toHaveAttribute(
    "href",
    "/?episode_key=demo&tab=runs&id=run&from=overview",
  );
  expect(table.getByRole("link", { name: /Verification/ })).toHaveAttribute(
    "href",
    "/?episode_key=demo&tab=labels&id=request&from=overview",
  );
  expect(table.getByRole("row", { name: /Window 2/ })).toHaveTextContent("—");
});

it("clears the previous series on project and episode changes", async () => {
  const history = vi
    .spyOn(ctApi, "qualityHistory")
    .mockResolvedValueOnce({ episode_active: false, results: [point] })
    .mockResolvedValue({ episode_active: false, results: [] });
  const { user, rerender } = renderWithProviders(
    <QualityTimeline projectId="a" episodeKey="one" />,
  );
  await user.click(screen.getByRole("tab", { name: "Table" }));
  expect(await screen.findByRole("table")).toBeVisible();
  rerender(<QualityTimeline projectId="b" episodeKey="one" />);
  expect(screen.queryByRole("table")).toBeNull();
  expect(await screen.findByText("No evidence windows")).toBeVisible();
  rerender(<QualityTimeline projectId="b" episodeKey="two" />);
  expect(await screen.findByText("No evidence windows")).toBeVisible();
  expect(history.mock.calls.map(([id, , , episode]) => [id, episode])).toEqual([
    ["a", "one"],
    ["b", "one"],
    ["b", "two"],
  ]);
});

it("shows a network error and retries to the empty state", async () => {
  const history = vi
    .spyOn(ctApi, "qualityHistory")
    .mockRejectedValue(new Error("Offline"));
  vi.useFakeTimers();
  const { user } = renderWithProviders(
    <QualityTimeline projectId="project" episodeKey="demo" />,
  );
  try {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3100);
    });
  } finally {
    vi.useRealTimers();
  }
  history.mockResolvedValue({ episode_active: false, results: [] });
  await user.click(await screen.findByRole("button", { name: "Retry" }));
  expect(await screen.findByText("No evidence windows")).toBeVisible();
});

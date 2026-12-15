import { screen, within } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import { results } from "test/fixtures/experiments";
import BenchmarkPage from "./BenchmarkPage";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/shared/api/client", () => ({ apiClient: { get } }));
afterEach(() => {
  get.mockReset();
});
function renderReport(search = "", data = results) {
  get.mockResolvedValue({ data });
  return renderWithProviders(
    <Routes>
      <Route
        path="/dashboard/experiments/benchmarks/:benchmarkId"
        element={<BenchmarkPage />}
      />
    </Routes>,
    { initialEntries: ["/dashboard/experiments/benchmarks/report" + search] },
  );
}

it("keeps per-model B4 values, ATC and ablations separate and links back to each sealed cell", async () => {
  renderReport("?metric=primary&seed=1701");
  expect(await screen.findByText("Fixture · simulated")).toBeVisible();
  expect(screen.getByText(/Recovery not measured/)).toBeVisible();
  expect(screen.getAllByRole("columnheader", { name: "B2-ATC" })).toHaveLength(
    2,
  );
  expect(
    screen.getByRole("columnheader", { name: "B4 · no-audit" }),
  ).toBeVisible();
  for (const [id, primary] of [
    ["9", "0.854339"],
    ["16", "0.65894"],
  ]) {
    const link = screen
      .getAllByRole("link")
      .find((el) => el.getAttribute("href")?.includes("cell=" + id));
    expect(link).toHaveTextContent(primary);
    expect(link).toHaveAttribute(
      "href",
      "/dashboard/experiments/benchmarks/report?metric=primary&seed=1701&cell=" +
        id,
    );
  }
});

it("distinguishes zero denominator, BLOCKED and unrun cells", async () => {
  const cell = results.cells[0];
  renderReport("", {
    ...results,
    cells: [
      {
        ...cell,
        degraded_segments: 0,
        detection_rate: null,
        missed_degradation_rate: null,
      },
    ],
    blocked: [
      {
        scope: cell.scope,
        episode: cell.episode,
        model: cell.model,
        scenario: cell.scenario,
        variant: cell.variant,
        seed: cell.seed,
        policy: "B1",
        ablation: null,
        status: "BLOCKED",
        reason: "No eligible cohort",
      },
    ],
  });
  expect(await screen.findByText("No eligible cohort")).toBeVisible();
  expect(screen.getByText("BLOCKED")).toBeVisible();
  expect(screen.getAllByText("Not run").length).toBeGreaterThan(0);
  expect(screen.getByText(/Undefined.*0\/0/)).toBeVisible();
});

it("shows the report's B4 minus control, direction and undefined sample SD for one pair", async () => {
  renderReport("?tab=paired&model=baf-mlp", {
    ...results,
    filters: { model: "baf-mlp" },
  });
  const row = within(await screen.findByRole("row", { name: /B0/ }));
  expect(row.getByText("+1")).toBeVisible();
  expect(row.getByText("SD undefined")).toBeVisible();
  expect(row.getByText("1")).toBeVisible();
  expect(screen.getByText(/Higher is better/)).toBeVisible();
});

it("shows label counts alongside the stacked chart and keeps filters in the URL", async () => {
  const { user } = renderReport(
    "?tab=cost&model=diabetes-logreg&scenario=S3&variant=age&policy=B4",
    {
      ...results,
      cells: [results.cells[4]],
      filters: {
        model: "diabetes-logreg",
        scenario: "S3",
        variant: "age",
        policy: "B4",
      },
    },
  );
  const row = within(await screen.findByRole("row", { name: /B4/ }));
  expect(row.getByText("50")).toBeVisible();
  expect(row.getByText("43")).toBeVisible();
  expect(row.getByText(/100%.*1\/1/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Policies" }));
  expect(screen.getByText("0.529792")).toBeVisible();
  expect(screen.getByText("0.536458")).toBeVisible();
  expect(
    screen.getByRole("link", { name: /B4/ }).getAttribute("href"),
  ).toContain("model=diabetes-logreg&scenario=S3&variant=age&policy=B4");
});

it("requests new paired statistics for the selected seed without forwarding the tab or metric", async () => {
  const { user } = renderReport("?tab=paired&metric=detection_rate");
  await user.click(await screen.findByRole("combobox", { name: "Seed" }));
  await user.click(screen.getByRole("option", { name: "1701" }));
  expect(get).toHaveBeenLastCalledWith(
    expect.stringMatching(/\/api\/experiments\/benchmarks\/report\/results\/$/),
    expect.objectContaining({ params: { seed: 1701 } }),
  );
});

it("opens a scored cell, links to the CT run and retains the report filters on return", async () => {
  const { user } = renderReport("?seed=1701&metric=primary");
  const cell = results.cells[3];
  const link = await screen.findByRole("link", {
    name: /baf-mlp S3 age 1701 B4 0.854339/,
  });
  get.mockResolvedValueOnce({
    data: {
      cell,
      timeline: [
        {
          ordinal: 1,
          rows: 64,
          positives: 16,
          stressed_rows: 0,
          harm: false,
          error: 0,
          primary: 1,
          brier: 0.0001,
          cbpe: 0.01,
          atc: 0,
        },
      ],
      ct_run_url: "/api/projects/project/ct/maintenance-runs/run/",
    },
  });
  await user.click(link);
  expect(await screen.findByText(cell.manifest_sha256)).toBeVisible();
  expect(screen.getByText(cell.design_sha256)).toBeVisible();
  expect(screen.getByText("0.0001")).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Open maintenance run" }),
  ).toHaveAttribute("href", "/dashboard/projects/project/ct?tab=runs&id=run");
  await user.click(screen.getByRole("button", { name: "Back to results" }));
  expect(
    await screen.findByRole("link", {
      name: /baf-mlp S3 age 1701 B4 0.854339/,
    }),
  ).toHaveAttribute(
    "href",
    "/dashboard/experiments/benchmarks/report?seed=1701&metric=primary&cell=9",
  );
});

const v2 = {
  ...results,
  benchmark: { ...results.benchmark, schema_version: 2 },
};
it("keeps simulated and absent candidates out of quality recovery", async () => {
  renderReport("?tab=updates", {
    ...v2,
    cells: [{ ...results.cells[3], source: "simulated", candidate: null }],
  });
  expect(await screen.findByText("Simulated")).toBeVisible();
  expect(screen.getAllByText(/Recovery not measured/).length).toBeGreaterThan(
    0,
  );
  expect(screen.queryByText(/Gate rejection rate/)).not.toBeInTheDocument();
});

it("separates replay time from missing wall time and explains a Gate rejection", async () => {
  renderReport("?tab=updates", {
    ...v2,
    gate_rates: [
      {
        model: "baf-mlp",
        source: "offline_candidate",
        total: 1,
        failed: 1,
        rejection_rate: 1,
        reasons: { minimum_primary_improvement: 1 },
      },
    ],
    cells: [
      {
        ...results.cells[3],
        source: "offline_candidate",
        candidate: {
          source: "offline_candidate",
          version: "simulated-test",
          measured_at: "2026-12-15T00:00:00Z",
          future: [],
          metric: "average_precision",
          delta: -0.02,
          reason: "minimum_primary_improvement",
          verdict: "fail",
          steps: { trigger: 2, train: 3, verdict: 3, promote: null },
          recovery: {
            degraded: 1,
            recovered: 0,
            censored_at_end: 1,
            segments: [
              {
                onset: 2,
                recovery: null,
                status: "censored",
                windows: null,
                replay_seconds: null,
                wall_seconds: null,
              },
            ],
          },
        },
      },
    ],
  });
  expect(
    await screen.findByText(/Insufficient observation time/),
  ).toBeVisible();
  expect(screen.getByText(/0 of 1/)).toBeVisible();
  expect(screen.getByText(/Primary improvement below minimum/)).toBeVisible();
  expect(screen.getByText(/Average precision/)).toHaveTextContent("-0.02");
  expect(screen.getByText(/Gate rejection rate/)).toHaveTextContent("100%");
});

it("shows missing groups and only flags a supplied threshold", async () => {
  const cell = results.cells[4];
  const group = {
    attribute: "gender",
    group: "Unknown",
    source: "simulated",
    n: 0,
    metric: "recall",
    champion: null,
    candidate: null,
    status: "missing_group",
    small_n_threshold: null,
    threshold_source: null,
  };
  renderReport("?tab=subgroups", {
    ...v2,
    cells: [
      {
        ...cell,
        subgroups: [
          group,
          {
            ...group,
            attribute: "medical_specialty",
            n: 2,
            status: "insufficient_data",
            small_n_threshold: 5,
            threshold_source: "fixture cutoff",
          },
        ],
      },
    ],
  });
  expect(await screen.findByText("Missing group")).toBeVisible();
  expect(screen.getByText(/fixture cutoff/)).toHaveTextContent("5");
  expect(screen.getByText(/No cutoff/)).toBeVisible();
});

it("displays sealed single-pair values and labels absent pairs", async () => {
  const row = {
    model: "baf-mlp",
    scenario: "S3",
    variant: "age",
    source: "simulated",
    ablation: "no-audit",
    paired_seeds: [1701],
    metric: "primary" as const,
    full: 0.8,
    ablated: 0.78,
    difference: 0.02,
    status: "partial",
  };
  renderReport("?tab=ablations&model=baf-mlp&metric=primary", {
    ...v2,
    filters: { model: "baf-mlp" },
    ablations: [
      row,
      {
        ...row,
        ablation: "one-round",
        paired_seeds: [],
        status: "unavailable",
        full: null,
        ablated: null,
        difference: null,
      },
    ],
  });
  expect(await screen.findByText("+0.02")).toBeVisible();
  expect(screen.getByText("No valid pairs for this metric")).toBeVisible();
  expect(screen.getByText(/Without the second verification/)).toBeVisible();
});

import { screen, within } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import { results } from "@/features/experiments/fixtures";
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

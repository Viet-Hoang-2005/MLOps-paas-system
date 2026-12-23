import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Routes, Route } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import { results, run, timeout } from "test/fixtures/resilience";
import ResiliencePage from "./ResiliencePage";
import ResilienceRunPage from "./ResilienceRunPage";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/shared/api/client", () => ({ apiClient: { get } }));
beforeEach(() => {
  get.mockReset();
});
function renderRun(language: "en" | "vi" = "en") {
  return renderWithProviders(
    <Routes>
      <Route path="/:runId" element={<ResilienceRunPage />} />
    </Routes>,
    { initialEntries: ["/" + run.id], language },
  );
}

it("shows nearest-rank uncertainty, counts and a keyboard link to evidence", async () => {
  get.mockResolvedValue({ data: results });
  const { user } = renderWithProviders(<ResiliencePage />);
  expect(await screen.findByText("7.5 s")).toBeVisible();
  expect(screen.getByText("5", { selector: "td" })).toBeVisible();
  expect(screen.getByText("3", { selector: "td" })).toBeVisible();
  expect(screen.getByText("observation_timeout")).toBeVisible();
  const idCell = screen.getByText(run.id.slice(0, 7));
  expect(idCell).toBeVisible();
  const row = idCell.closest("tr");
  expect(row).not.toBeNull();
  const link = within(row!).getByRole("link", {
    name: new RegExp(run.variant),
  });
  link.focus();
  await user.keyboard("{Enter}");
  expect(link).toHaveAttribute(
    "href",
    "/dashboard/experiments/resilience/" + run.id,
  );
});
it("submits all filters including inclusive UTC instants, and resets", async () => {
  get.mockResolvedValue({ data: { runs: [], aggregates: [] } });
  const { user } = renderWithProviders(<ResiliencePage />);
  expect(await screen.findByText("No matching runs")).toBeVisible();
  await user.click(screen.getByRole("combobox", { name: "Group" }));
  await user.click(screen.getByText("5"));
  await user.click(screen.getByRole("combobox", { name: "Outcome" }));
  await user.click(screen.getByText("Timeout"));
  await user.type(screen.getByLabelText("Variant"), run.variant);
  await user.type(screen.getByLabelText("Project ID"), run.project_id);
  fireEvent.change(screen.getByLabelText("From (UTC)"), {
    target: { value: "2026-12-15T08:00" },
  });
  fireEvent.change(screen.getByLabelText("To (UTC)"), {
    target: { value: "2026-12-15T09:00" },
  });
  await user.click(screen.getByRole("button", { name: "Apply filters" }));
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(
      expect.stringMatching(/experiments\/resilience\/$/),
      expect.objectContaining({
        params: {
          scenario: "5",
          variant: run.variant,
          outcome: "timeout",
          project_id: run.project_id,
          from: "2026-12-15T08:00:00.000Z",
          to: "2026-12-15T09:00:00.000Z",
        },
      }),
    ),
  );
  await user.click(screen.getByRole("button", { name: "Reset" }));
  expect(screen.getByLabelText("Project ID")).toHaveValue("");
});
it("shows UTC timeline, probes, business links and bounded Grafana URL", async () => {
  get
    .mockResolvedValueOnce({ data: run })
    .mockResolvedValue({ data: { build_id: "build" } });
  renderRun();
  expect(
    await screen.findByText(/08:00:09/, { selector: "time" }),
  ).toBeVisible();
  expect(screen.getByText("champion_restored")).toBeVisible();
  expect(screen.getAllByText("v17")).toHaveLength(10);
  const { maintenance_run_id, deployment_id, version_id } = run.business_ids;
  expect(screen.getByText(maintenance_run_id).closest("a")).toHaveAttribute(
    "href",
    `/dashboard/projects/${run.project_id}/ct?tab=runs&id=${maintenance_run_id}`,
  );
  expect(screen.getByText(version_id).closest("a")).toHaveAttribute(
    "href",
    `/dashboard/projects/${run.project_id}/versions?versionId=${version_id}`,
  );
  await waitFor(() =>
    expect(screen.getByText(deployment_id).closest("a")).toHaveAttribute(
      "href",
      `/dashboard/deployment/run/${run.project_id}/build?deploymentId=${deployment_id}`,
    ),
  );
  expect(screen.getByRole("link", { name: /Grafana/ })).toHaveAttribute(
    "href",
    `https://grafana.mlops-nids-nt114.id.vn/d/ct-resilience/ct-resilience?from=${run.grafana_range.from}&to=${run.grafana_range.to}`,
  );
});
it("keeps missing observations and invariant failures explicit in Vietnamese", async () => {
  get.mockResolvedValue({
    data: {
      ...timeout,
      invariants: { budget: false },
      invariant_reasons: { budget: "over_quota" },
    },
  });
  renderRun("vi");
  expect((await screen.findAllByText("Hết thời gian")).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/observation_timeout/).length).toBeGreaterThan(1);
  expect(screen.getByText(/over_quota/)).toBeVisible();
  expect(screen.queryByText("0 s")).toBeNull();
});
it("distinguishes rejection latency from recovery and measured zeros", async () => {
  get.mockResolvedValue({
    data: {
      ...timeout,
      outcome: "passed",
      reason: "gate_rejected",
      handling_seconds: 0.25,
      predict_interruption_seconds: 0,
    },
  });
  renderRun();
  expect(await screen.findByText("0.25 s")).toBeVisible();
  expect(screen.getAllByText(/N\/A · gate_rejected/).length).toBeGreaterThan(0);
  expect(screen.getByText("0 s")).toBeVisible();
});
it.each([false, true])(
  "handles permission denial (detail %s)",
  async (detail) => {
    get.mockRejectedValue({ isAxiosError: true, response: { status: 403 } });
    if (detail) renderRun();
    else renderWithProviders(<ResiliencePage />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Research access required",
    );
    expect(screen.queryByText(/Grafana/)).toBeNull();
  },
);
it("allows retry after transport failure", async () => {
  get
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValue({ data: results });
  const { user } = renderWithProviders(<ResiliencePage />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("7.5 s")).toBeVisible();
});

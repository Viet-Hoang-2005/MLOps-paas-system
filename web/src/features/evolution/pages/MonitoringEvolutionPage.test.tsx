import { screen } from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import { MonitoringEvolutionPage } from "./MonitoringEvolutionPage";
import type {
  DriftMonitoringJob,
  DriftMonitoringResult,
} from "@/features/monitoring/types";

const { useDriftMonitoringJobs, useDriftMonitor } = vi.hoisted(() => ({
  useDriftMonitoringJobs: vi.fn(),
  useDriftMonitor: vi.fn(),
}));

vi.mock("@/features/monitoring/hooks/useDriftMonitoring", () => ({
  useDriftMonitoringJobs,
  useDriftMonitor,
}));

function LocationEcho() {
  const loc = useLocation();
  return <div data-testid="location">{`${loc.pathname}${loc.search}`}</div>;
}

const makeRun = (
  overrides: Partial<DriftMonitoringResult> & { id: string },
): DriftMonitoringResult => ({
  status: "completed",
  report_html_uri: "",
  report_json_uri: "",
  summary_uri: "",
  drift_score: null,
  has_drift: null,
  summary: {},
  error_message: "",
  started_at: "2026-12-20T01:00:00Z",
  completed_at: "2026-12-20T01:01:00Z",
  created_at: "2026-12-20T01:00:00Z",
  ...overrides,
});

const makeJob = (
  id: string,
  version_id: string,
  name: string,
  runs: DriftMonitoringResult[] = [],
): DriftMonitoringJob => ({
  id,
  project_id: "proj-1",
  version_id,
  name,
  reference_name: "reference.csv",
  backend: "evidently",
  is_active: true,
  trigger_threshold: 1000,
  created_at: "2026-12-20T00:00:00Z",
  updated_at: "2026-12-20T00:00:00Z",
  runs,
});

beforeEach(() => {
  useDriftMonitoringJobs.mockReset();
  useDriftMonitor.mockReset();
});

describe("MonitoringEvolutionPage", () => {
  it("shows empty state for v2 even when v1 has only one monitor and routes to /dashboard/monitoring/new?projectId=...", async () => {
    const v1Job = makeJob("mon-1", "v1", "data_drift");
    useDriftMonitoringJobs.mockReturnValue({ data: [v1Job], isLoading: false });
    useDriftMonitor.mockReturnValue({ data: undefined, isLoading: false });

    const { user } = renderWithProviders(
      <Routes>
        <Route
          path="/"
          element={
            <MonitoringEvolutionPage projectId="proj-1" versionId="v2" />
          }
        />
        <Route path="/dashboard/monitoring/new" element={<LocationEcho />} />
      </Routes>,
      { initialEntries: ["/"] },
    );

    expect(screen.getByText("No Drift Monitor Configured")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Configure Drift Monitor" }),
    );
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/dashboard/monitoring/new?projectId=proj-1",
    );
  });

  it("lists multiple monitors for v1, lets user switch, and excludes failed/running runs from drift rate", async () => {
    const monA = makeJob("mon-aaaa1111", "v1", "data_drift", [
      makeRun({
        id: "r1",
        status: "completed",
        has_drift: true,
        drift_score: 0.4,
        created_at: "2026-12-20T01:00:00Z",
      }),
      makeRun({
        id: "r2",
        status: "completed",
        has_drift: false,
        drift_score: 0.02,
        created_at: "2026-12-20T02:00:00Z",
      }),
      makeRun({
        id: "r3",
        status: "failed",
        has_drift: null,
        created_at: "2026-12-20T03:00:00Z",
      }),
      makeRun({
        id: "r4",
        status: "running",
        has_drift: null,
        created_at: "2026-12-20T04:00:00Z",
      }),
    ]);
    const monB = makeJob("mon-bbbb2222", "v1", "target_drift", [
      makeRun({
        id: "r5",
        status: "failed",
        has_drift: null,
        created_at: "2026-12-20T05:00:00Z",
      }),
    ]);

    useDriftMonitoringJobs.mockReturnValue({
      data: [monA, monB],
      isLoading: false,
    });
    useDriftMonitor.mockImplementation((id?: string) => ({
      data: id === monB.id ? monB : id === monA.id ? monA : undefined,
      isLoading: false,
    }));

    const { user } = renderWithProviders(
      <MonitoringEvolutionPage projectId="proj-1" versionId="v1" />,
    );

    expect(screen.getByText("50%")).toBeVisible();
    expect(screen.getByText("Based on 2 completed runs")).toBeVisible();

    await user.click(
      screen.getByRole("combobox", { name: "Select drift monitor" }),
    );
    await user.click(
      screen.getByRole("option", { name: "target_drift (mon-bbbb)" }),
    );

    expect(screen.getByText("Insufficient data")).toBeVisible();
  });
});

import { screen } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import DriftMonitoringPage from "./DriftMonitoringPage";
import type { DriftMonitoringJob } from "@/features/monitoring/types";

const {
  useDriftMonitoringJobs,
  useDeleteDriftMonitoringJob,
  useRenameDriftMonitor,
  useRenameDriftRun,
  useRunDriftMonitoringJob,
  useProjectVersions,
} = vi.hoisted(() => ({
  useDriftMonitoringJobs: vi.fn(),
  useDeleteDriftMonitoringJob: vi.fn(),
  useRenameDriftMonitor: vi.fn(),
  useRenameDriftRun: vi.fn(),
  useRunDriftMonitoringJob: vi.fn(),
  useProjectVersions: vi.fn(),
}));

vi.mock("@/features/monitoring/hooks/useDriftMonitoring", () => ({
  useDriftMonitoringJobs,
  useDeleteDriftMonitoringJob,
  useRenameDriftMonitor,
  useRenameDriftRun,
  useRunDriftMonitoringJob,
}));

vi.mock("@/features/versions/hooks/useProjectVersions", () => ({
  useProjectVersions,
}));
vi.mock("@/features/projects/components/ProjectPageSelect", () => ({
  ProjectPageSelect: () => <div data-testid="project-page-select" />,
}));

const jobs: DriftMonitoringJob[] = [
  {
    id: "mon-1",
    project_id: "proj-1",
    version_id: "ver-1",
    name: "data_drift",
    reference_name: "ref.csv",
    backend: "evidently",
    is_active: true,
    trigger_threshold: 1000,
    created_at: "2026-12-20T00:00:00Z",
    updated_at: "2026-12-20T00:00:00Z",
    runs: [
      {
        id: "run-drift-1",
        status: "completed",
        has_drift: true,
        drift_score: 0.42,
        report_html_uri: "https://s3/report.html",
        report_json_uri: "https://s3/report.json",
        summary_uri: "https://s3/summary.json",
        summary: {},
        error_message: "",
        started_at: "2026-12-22T01:00:00Z",
        completed_at: "2026-12-22T01:02:00Z",
        created_at: "2026-12-22T01:00:00Z",
      },
      {
        id: "run-fail-2",
        status: "failed",
        has_drift: null,
        drift_score: null,
        report_html_uri: "",
        report_json_uri: "",
        summary_uri: "",
        summary: {},
        error_message: "Timeout",
        started_at: "2026-12-21T01:00:00Z",
        completed_at: null,
        created_at: "2026-12-21T01:00:00Z",
      },
    ],
  },
];

beforeEach(() => {
  useDriftMonitoringJobs.mockReturnValue({
    data: jobs,
    isLoading: false,
    error: null,
  });
  useDeleteDriftMonitoringJob.mockReturnValue({
    mutate: vi.fn(),
    isPending: false,
    error: null,
    reset: vi.fn(),
  });
  useRunDriftMonitoringJob.mockReturnValue({ mutate: vi.fn() });
  useRenameDriftMonitor.mockReturnValue({
    mutateAsync: vi.fn(),
    isPending: false,
  });
  useRenameDriftRun.mockReturnValue({
    mutateAsync: vi.fn(),
    isPending: false,
  });
  useProjectVersions.mockReturnValue({
    data: [{ id: "ver-1", version: "1" }],
  });
});

describe("DriftMonitoringPage", () => {
  it("renders KPI summary and switches between Monitors, Overview, and Run history", async () => {
    const { user } = renderWithProviders(
      <Routes>
        <Route
          path="/dashboard/projects/:modelId/monitoring"
          element={<DriftMonitoringPage />}
        />
      </Routes>,
      { initialEntries: ["/dashboard/projects/proj-1/monitoring"] },
    );

    expect(screen.getByText("mon-1")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Overview" }));
    expect(screen.getByText("Active monitors summary")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open Continuous Training" }),
    ).toHaveAttribute("href", "/dashboard/projects/proj-1/ct");

    await user.click(screen.getByRole("button", { name: "Run history" }));
    expect(screen.getByText("run-drif")).toBeVisible();
    expect(screen.getByText("run-fail")).toBeVisible();
  });
});

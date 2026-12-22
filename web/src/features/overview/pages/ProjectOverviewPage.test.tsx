import { screen } from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import ProjectOverviewPage from "./ProjectOverviewPage";
import type { ModelProject } from "@/features/projects/types";

const { useModelProject, useRunningAttributes } = vi.hoisted(() => ({
  useModelProject: vi.fn(),
  useRunningAttributes: vi.fn(),
}));

vi.mock("@/features/projects/hooks/useModelProject", () => ({
  useModelProject,
}));

vi.mock("@/features/projects/hooks/useProjectAssets", () => ({
  useRunningAttributes,
}));

vi.mock("@/features/overview/components/ProjectServingAction", () => ({
  ProjectServingAction: () => <button type="button">ServingAction</button>,
}));

vi.mock("@/features/overview/components/ModelStatusLine", () => ({
  ModelStatusLine: () => <div data-testid="status-line">StatusLine</div>,
}));

vi.mock("@/features/overview/components/ResourceUsageChart", () => ({
  ResourceUsageChart: () => <div data-testid="metrics-chart">Metrics</div>,
}));

vi.mock("@/features/overview/components/RuntimeLogsPanel", () => ({
  RuntimeLogsPanel: () => <div data-testid="runtime-logs">Logs</div>,
}));

function LocationEcho() {
  const loc = useLocation();
  return <div data-testid="location">{`${loc.pathname}${loc.search}`}</div>;
}

const runningModel: ModelProject = {
  id: "p1",
  name: "Diabetes-logreg",
  description: "Clinical classifier",
  flavor: "sklearn",
  access_mode: "private",
  lifecycle_status: "running",
  deletion_state: "active",
  latest_version_id: "ver-1",
  endpoint_url: "https://api.example.com/projects/p1/champion/predict",
  active_endpoint: {
    id: "ep-1",
    deployment_id: "dep-1",
    version_id: "ver-1",
    version_number: "v1",
    url: "https://api.example.com/projects/p1/champion/predict",
    health_url: "https://api.example.com/health",
    health_status: "healthy",
    deployment_status: "succeeded",
    registration_status: "registered",
    last_checked_at: "2026-12-22T00:00:00Z",
  },
  preview_revision: 1,
  preview_changed: false,
  is_active: true,
  created_at: "2026-12-20T00:00:00Z",
  updated_at: "2026-12-20T00:00:00Z",
};

beforeEach(() => {
  useModelProject.mockReturnValue({
    data: runningModel,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
  useRunningAttributes.mockReturnValue({
    data: { input_schema: { properties: { age: { type: "integer" } } } },
    isLoading: false,
  });
});

describe("ProjectOverviewPage", () => {
  it("renders 5 runtime tabs and displays both Champion and Version endpoints", async () => {
    const { user } = renderWithProviders(
      <Routes>
        <Route
          path="/dashboard/projects/:modelId/overview"
          element={<ProjectOverviewPage />}
        />
      </Routes>,
      { initialEntries: ["/dashboard/projects/p1/overview"] },
    );

    expect(screen.getByTestId("status-line")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Endpoints" }));
    expect(
      screen.getByText("https://api.example.com/projects/p1/champion/predict"),
    ).toBeVisible();
    expect(
      screen.getByText(
        "https://api.example.com/model-versions/ver-1/predict",
      ),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Metrics" }));
    expect(screen.getByTestId("metrics-chart")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Logs" }));
    expect(screen.getByTestId("runtime-logs")).toBeVisible();
  });

  it("redirects legacy ?tab=code URL to Model Versions", () => {
    renderWithProviders(
      <Routes>
        <Route
          path="/dashboard/projects/:modelId/overview"
          element={<ProjectOverviewPage />}
        />
        <Route
          path="/dashboard/projects/:modelId/evolution"
          element={<LocationEcho />}
        />
      </Routes>,
      { initialEntries: ["/dashboard/projects/p1/overview?tab=code"] },
    );

    expect(screen.getByTestId("location")).toHaveTextContent(
      "/dashboard/projects/p1/evolution?tab=code",
    );
  });
});

import { screen } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import ProjectOverviewPage from "./ProjectOverviewPage";
import type { ModelProject } from "@/features/projects/types";

const { useProjectOverview, useRunningAttributes } = vi.hoisted(() => ({
  useProjectOverview: vi.fn(),
  useRunningAttributes: vi.fn(),
}));

vi.mock("@/features/projects/components/ProjectPageSelect", () => ({
  ProjectPageSelect: () => <div data-testid="project-page-select" />,
}));

vi.mock("@/features/overview/hooks/useProjectOverview", () => ({
  useProjectOverview,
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

vi.mock("@/features/overview/components/ModelPredictionsTesting", () => ({
  ModelPredictionsTesting: () => (
    <div data-testid="prediction-testing">PredictionTesting</div>
  ),
}));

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
  useProjectOverview.mockReturnValue({
    project: { data: runningModel, isLoading: false, isError: false, refetch: vi.fn() },
    model: runningModel,
    hasRunning: true,
    isPreview: false,
    effectiveVersionId: "ver-1",
    source: { data: undefined, isLoading: false, isError: false, refetch: vi.fn() },
    reference: { data: undefined, isLoading: false, isError: false, refetch: vi.fn() },
    attributes: { data: undefined, isLoading: false, isError: false, refetch: vi.fn() },
    preview: { data: undefined, isLoading: false, isError: false },
    previewSourceAsset: undefined,
    previewRefAsset: undefined,
    previewSource: { data: undefined, isLoading: false, isError: false },
    previewReference: { data: undefined, isLoading: false, isError: false },
  });
  useRunningAttributes.mockReturnValue({
    data: { input_schema: { properties: { age: { type: "integer" } } } },
    isLoading: false,
  });
});

describe("ProjectOverviewPage", () => {
  it("renders classic tabs with standalone Prediction Test tab", async () => {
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
    expect(screen.getByTestId("metrics-chart")).toBeVisible();
    expect(
      screen.getByText("https://api.example.com/projects/p1/champion/predict"),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Prediction Test" }));
    expect(screen.getByTestId("prediction-testing")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Information" }));
    expect(screen.getAllByText("Diabetes-logreg").length).toBeGreaterThanOrEqual(
      2,
    );
  });

  it("opens the Edit Project info dialog from the banner button", async () => {
    const { user } = renderWithProviders(
      <Routes>
        <Route
          path="/dashboard/projects/:modelId/overview"
          element={<ProjectOverviewPage />}
        />
      </Routes>,
      { initialEntries: ["/dashboard/projects/p1/overview"] },
    );

    await user.click(
      screen.getByRole("button", { name: "Edit Project info" }),
    );
    expect(
      screen.getByRole("dialog", { name: "Edit Project info" }),
    ).toBeVisible();
  });
});

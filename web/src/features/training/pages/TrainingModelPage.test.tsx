import { screen } from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import TrainingModelPage from "./TrainingModelPage";

const {
  useTrainingWorkspaces,
  useTrainingWorkspaceActions,
  useProjectList,
  useTrainingJobsList,
} = vi.hoisted(() => ({
  useTrainingWorkspaces: vi.fn(),
  useTrainingWorkspaceActions: vi.fn(),
  useProjectList: vi.fn(),
  useTrainingJobsList: vi.fn(),
}));

vi.mock("@/features/training/hooks/useTrainingWorkspaces", () => ({
  useTrainingWorkspaces,
  useTrainingWorkspaceActions,
}));

vi.mock("@/features/training/hooks/useTrainingJobsList", () => ({
  useTrainingJobsList,
}));

vi.mock("@/features/projects/hooks/useModelProjects", () => ({
  useProjectList,
}));

function LocationEcho() {
  const loc = useLocation();
  return <div data-testid="location">{loc.pathname}</div>;
}

beforeEach(() => {
  useTrainingWorkspaces.mockReset().mockReturnValue({
    data: { workspaces: [] },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
  useTrainingWorkspaceActions.mockReset().mockReturnValue({
    create: { mutate: vi.fn(), isPending: false },
    remove: vi.fn(),
    refresh: vi.fn(),
    clear: vi.fn(),
  });
  useProjectList.mockReset().mockReturnValue({
    data: {
      models: [
        { id: "proj-1", name: "Diabetes-logreg" },
        { id: "proj-2", name: "BAF-MLP" },
      ],
    },
  });
  useTrainingJobsList.mockReset().mockReturnValue({
    data: {
      training_jobs: [
        {
          id: "job-cpu-111111",
          workspace_id: "ws-1111111111",
          project_id: "proj-1",
          project_name: "Diabetes-logreg",
          accelerator_type: "none",
          accelerator_model: "",
          status: "completed",
          runtime_seconds: 120,
          output_available: true,
          deletion_pending: false,
          created_at: "2026-12-22T01:00:00Z",
        },
        {
          id: "job-gpu-222222",
          workspace_id: "ws-2222222222",
          project_id: "proj-2",
          project_name: "BAF-MLP",
          accelerator_type: "gpu",
          accelerator_model: "a10g",
          status: "running",
          runtime_seconds: 600,
          output_available: false,
          deletion_pending: false,
          created_at: "2026-12-22T02:00:00Z",
        },
      ],
    },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
});

describe("TrainingModelPage URL project filter sync", () => {
  it("syncs project filter with :modelId in URL and allows clearing back to all projects", async () => {
    const { user } = renderWithProviders(
      <>
        <Routes>
          <Route
            path="/dashboard/projects/:modelId/training"
            element={<TrainingModelPage />}
          />
          <Route path="/dashboard/training" element={<TrainingModelPage />} />
        </Routes>
        <LocationEcho />
      </>,
      { initialEntries: ["/dashboard/projects/proj-1/training"] },
    );

    expect(useTrainingWorkspaces).toHaveBeenCalledWith("proj-1");
    expect(screen.getByRole("button", { name: "Clear filter" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Clear filter" }));
    expect(screen.getByTestId("location")).toHaveTextContent(
      "/dashboard/training",
    );
    expect(useTrainingWorkspaces).toHaveBeenLastCalledWith("all");
  });

  it("displays tenant-wide Jobs tab and filters by Compute (CPU/GPU)", async () => {
    const { user } = renderWithProviders(
      <Routes>
        <Route path="/dashboard/training" element={<TrainingModelPage />} />
      </Routes>,
      { initialEntries: ["/dashboard/training?tab=jobs"] },
    );

    expect(screen.getByText("job-cpu-111111")).toBeVisible();
    expect(screen.getByText("job-gpu-222222")).toBeVisible();

    await user.click(screen.getByRole("combobox", { name: "Compute" }));
    await user.click(screen.getByRole("option", { name: "GPU" }));

    expect(screen.queryByText("job-cpu-111111")).toBeNull();
    expect(screen.getByText("job-gpu-222222")).toBeVisible();
  });
});

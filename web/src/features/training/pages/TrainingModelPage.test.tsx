import { screen } from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import TrainingModelPage from "./TrainingModelPage";

const { useTrainingWorkspaces, useTrainingWorkspaceActions, useProjectList } =
  vi.hoisted(() => ({
    useTrainingWorkspaces: vi.fn(),
    useTrainingWorkspaceActions: vi.fn(),
    useProjectList: vi.fn(),
  }));

vi.mock("@/features/training/hooks/useTrainingWorkspaces", () => ({
  useTrainingWorkspaces,
  useTrainingWorkspaceActions,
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
});

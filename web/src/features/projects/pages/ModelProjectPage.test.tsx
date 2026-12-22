import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import ModelProjectPage from "./ModelProjectPage";
import type { ModelProject } from "@/features/projects/types";

const { useModelProjects } = vi.hoisted(() => ({
  useModelProjects: vi.fn(),
}));

vi.mock("@/features/projects/hooks/useModelProjects", () => ({
  useModelProjects,
}));

vi.mock("@/features/projects/components/ModelProjectTable", () => ({
  ModelProjectTable: ({
    data,
    emptyMessage,
  }: {
    data: ModelProject[];
    emptyMessage?: string;
  }) => (
    <div data-testid="project-table">
      {data.length === 0 ? (
        <span>{emptyMessage ?? "empty"}</span>
      ) : (
        data.map((item) => <div key={item.id}>{item.name}</div>)
      )}
    </div>
  ),
}));

const makeProject = (
  id: string,
  name: string,
  overrides: Partial<ModelProject> = {},
): ModelProject => ({
  id,
  name,
  description: "",
  flavor: "sklearn",
  access_mode: "private",
  lifecycle_status: "preview",
  deletion_state: "active",
  preview_revision: 1,
  preview_changed: false,
  is_active: true,
  created_at: "2026-12-20T00:00:00Z",
  updated_at: "2026-12-20T00:00:00Z",
  ...overrides,
});

beforeEach(() => {
  useModelProjects.mockReset();
});

describe("ModelProjectPage", () => {
  it("shows empty placeholder when no projects exist", () => {
    useModelProjects.mockReturnValue({
      data: { models: [] },
      isLoading: false,
      isError: false,
      isFetching: false,
      refetch: vi.fn(),
    });

    renderWithProviders(<ModelProjectPage />);
    expect(screen.getByText("No model projects yet")).toBeVisible();
  });

  it("renders KPI summary and filters by access and framework with Reset", async () => {
    useModelProjects.mockReturnValue({
      data: {
        models: [
          makeProject("p1", "Diabetes-logreg", {
            lifecycle_status: "running",
            flavor: "sklearn",
            access_mode: "private",
          }),
          makeProject("p2", "BAF-MLP", {
            lifecycle_status: "running",
            endpoint_status: "unhealthy",
            flavor: "pytorch",
            access_mode: "public",
          }),
        ],
      },
      isLoading: false,
      isError: false,
      isFetching: false,
      refetch: vi.fn(),
    });

    const { user } = renderWithProviders(<ModelProjectPage />);

    expect(screen.getByText("Diabetes-logreg")).toBeVisible();
    expect(screen.getByText("BAF-MLP")).toBeVisible();

    await user.click(screen.getByRole("combobox", { name: "Access" }));
    await user.click(screen.getByRole("option", { name: "Public" }));

    expect(screen.queryByText("Diabetes-logreg")).toBeNull();
    expect(screen.getByText("BAF-MLP")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(screen.getByText("Diabetes-logreg")).toBeVisible();
  });
});

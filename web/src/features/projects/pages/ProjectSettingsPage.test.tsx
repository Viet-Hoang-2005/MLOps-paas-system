import { screen } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import ProjectSettingsPage from "./ProjectSettingsPage";
import type { ModelProject } from "@/features/projects/types";

const { useModelProject, useProjectActions } = vi.hoisted(() => ({
  useModelProject: vi.fn(),
  useProjectActions: vi.fn(),
}));

vi.mock("@/features/projects/hooks/useModelProject", () => ({
  useModelProject,
}));

vi.mock("@/features/projects/hooks/useProjectActions", () => ({
  useProjectActions,
}));

vi.mock("@/features/projects/components/ModelPreviewEditor", () => ({
  ModelPreviewEditor: () => (
    <div data-testid="preview-editor">Preview editor ready</div>
  ),
}));

const model: ModelProject = {
  id: "p1",
  name: "Diabetes-logreg",
  description: "Clinical classifier",
  flavor: "sklearn",
  access_mode: "private",
  lifecycle_status: "running",
  deletion_state: "active",
  preview_revision: 2,
  preview_changed: false,
  is_active: true,
  created_at: "2026-12-20T00:00:00Z",
  updated_at: "2026-12-20T00:00:00Z",
};

beforeEach(() => {
  useModelProject.mockReturnValue({
    data: model,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
  useProjectActions.mockReturnValue({
    update: { mutate: vi.fn(), isPending: false, isError: false, error: null },
    remove: { mutate: vi.fn(), isPending: false, isError: false, error: null },
  });
});

describe("ProjectSettingsPage", () => {
  it("switches across General, Model Preview, Access, and Danger Zone tabs", async () => {
    const { user } = renderWithProviders(
      <Routes>
        <Route
          path="/dashboard/projects/:modelId/settings"
          element={<ProjectSettingsPage />}
        />
      </Routes>,
      { initialEntries: ["/dashboard/projects/p1/settings"] },
    );

    expect(screen.getByDisplayValue("Diabetes-logreg")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Model Preview" }));
    expect(screen.getByTestId("preview-editor")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Access" }));
    expect(screen.getByText("API access mode")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Danger Zone" }));
    expect(screen.getByText("Delete this model project")).toBeVisible();
  });
});

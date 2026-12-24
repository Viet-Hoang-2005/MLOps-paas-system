import { screen } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import ProjectEditingPage from "./ProjectEditingPage";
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
vi.mock("@/features/projects/components/ProjectPageSelect", () => ({
  ProjectPageSelect: () => <div data-testid="project-page-select" />,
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

describe("ProjectEditingPage", () => {
  it("merges Access into Model Info, supports Cancel state, and switches tabs", async () => {
    const { user } = renderWithProviders(
      <Routes>
        <Route
          path="/dashboard/projects/:modelId/settings"
          element={<ProjectEditingPage />}
        />
      </Routes>,
      { initialEntries: ["/dashboard/projects/p1/settings"] },
    );

    const nameInput = screen.getByDisplayValue("Diabetes-logreg");
    expect(nameInput).toBeVisible();
    expect(screen.getByText("Access mode")).toBeVisible();

    const cancelButton = screen.getByRole("button", { name: "Cancel" });
    const saveButton = screen.getByRole("button", { name: "Save changes" });
    expect(cancelButton).toBeDisabled();
    expect(saveButton).toBeDisabled();

    await user.clear(nameInput);
    await user.type(nameInput, "Diabetes-v2");
    expect(cancelButton).toBeEnabled();
    expect(saveButton).toBeEnabled();

    await user.click(cancelButton);
    expect(screen.getByDisplayValue("Diabetes-logreg")).toBeVisible();
    expect(cancelButton).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Model Preview" }));
    expect(screen.getByTestId("preview-editor")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Danger Zone" }));
    expect(screen.getByText("Delete this model project")).toBeVisible();
  });
});

it("asks for confirmation before making an existing prediction endpoint public", async () => {
  const update = useProjectActions().update.mutate;
  const { user } = renderWithProviders(
    <Routes>
      <Route
        path="/dashboard/projects/:modelId/settings"
        element={<ProjectEditingPage />}
      />
    </Routes>,
    { initialEntries: ["/dashboard/projects/p1/settings"] },
  );

  await user.click(screen.getByRole("radio", { name: /Public API/ }));
  await user.click(screen.getByRole("button", { name: "Save changes" }));
  expect(screen.getByRole("alertdialog")).toHaveTextContent(
    /automatic cutover/i,
  );
  expect(update).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Confirm" }));
  expect(update).toHaveBeenCalledWith(
    expect.objectContaining({
      payload: expect.objectContaining({ access_mode: "public" }),
    }),
  );
});

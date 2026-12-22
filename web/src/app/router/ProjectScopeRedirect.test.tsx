import { screen } from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import { ProjectScopeRedirect } from "./ProjectScopeRedirect";

const { useModelSelection } = vi.hoisted(() => ({
  useModelSelection: vi.fn(),
}));

vi.mock("@/features/projects/hooks/useModelSelection", () => ({
  useModelSelection,
}));

function LocationEcho() {
  const loc = useLocation();
  return <div data-testid="location">{`${loc.pathname}${loc.search}`}</div>;
}

beforeEach(() => {
  useModelSelection.mockReset();
});

describe("ProjectScopeRedirect", () => {
  it("redirects to the selected project and preserves valid query parameters", () => {
    useModelSelection.mockReturnValue({
      selectedModel: { id: "proj-1", name: "Diabetes" },
      loading: false,
    });

    renderWithProviders(
      <Routes>
        <Route
          path="/dashboard/ct"
          element={<ProjectScopeRedirect section="ct" />}
        />
        <Route
          path="/dashboard/projects/:modelId/ct"
          element={<LocationEcho />}
        />
      </Routes>,
      { initialEntries: ["/dashboard/ct?tab=revisions"] },
    );

    expect(screen.getByTestId("location")).toHaveTextContent(
      "/dashboard/projects/proj-1/ct?tab=revisions",
    );
  });

  it("renders empty placeholder with New Model Project CTA when no project exists", () => {
    useModelSelection.mockReturnValue({
      selectedModel: null,
      loading: false,
    });

    renderWithProviders(
      <Routes>
        <Route
          path="/dashboard/overview"
          element={<ProjectScopeRedirect section="overview" />}
        />
      </Routes>,
      { initialEntries: ["/dashboard/overview"] },
    );

    expect(screen.getByText("No model selected")).toBeVisible();
    expect(
      screen.getByRole("button", { name: "New Model Project" }),
    ).toBeVisible();
  });
});

import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import Sidebar from "./Sidebar";

const { useModelSelection, useBenchmarks, useReplays, getProfile, useAuth } =
  vi.hoisted(() => ({
    useModelSelection: vi.fn(),
    useBenchmarks: vi.fn(),
    useReplays: vi.fn(),
    getProfile: vi.fn(),
    useAuth: vi.fn(),
  }));

vi.mock("@/features/projects/hooks/useModelSelection", () => ({
  useModelSelection,
}));
vi.mock("@/features/experiments/hooks/useBenchmarks", () => ({
  useBenchmarks,
}));
vi.mock("@/features/experiments/hooks/useReplays", () => ({
  useReplays,
}));
vi.mock("@/features/settings/api/profileApi", () => ({
  getProfile,
}));
vi.mock("@/features/auth/hooks/useAuth", () => ({
  useAuth,
}));

beforeEach(() => {
  useModelSelection.mockReturnValue({
    models: [{ id: "p1", name: "Diabetes-logreg" }],
    selectedModel: { id: "p1", name: "Diabetes-logreg" },
    selectModel: vi.fn(),
    loading: false,
  });
  useBenchmarks.mockReturnValue({ isSuccess: true });
  useReplays.mockReturnValue({ isSuccess: true });
  useAuth.mockReturnValue({ logout: vi.fn() });
});

describe("Sidebar 4-group navigation", () => {
  it("hides Administration for non-staff users and renders Model Versions label", () => {
    getProfile.mockResolvedValue({ is_staff: false });

    renderWithProviders(
      <Sidebar
        collapsed={false}
        mobileOpen={false}
        onToggle={vi.fn()}
        onCloseMobile={vi.fn()}
      />,
    );

    expect(screen.getByRole("link", { name: "Model Projects" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Training" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Experiments" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Model Versions" })).toHaveAttribute(
      "href",
      "/dashboard/projects/p1/evolution",
    );
    expect(screen.queryByRole("link", { name: "Admin Console" })).toBeNull();
  });

  it("shows Administration group for staff users", async () => {
    getProfile.mockResolvedValue({ is_staff: true });

    renderWithProviders(
      <Sidebar
        collapsed={false}
        mobileOpen={false}
        onToggle={vi.fn()}
        onCloseMobile={vi.fn()}
      />,
    );

    expect(
      await screen.findByRole("link", { name: "Admin Console" }),
    ).toBeVisible();
  });
});

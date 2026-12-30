import { VersionLineage } from "@/features/versions/components/VersionLineage";
import type { ModelVersion } from "@/features/versions/types";
import { renderWithProviders } from "test/renderWithProviders";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

describe("VersionLineage Component", () => {
  const v1 = {
    id: "1",
    version: "v1",
    registered_at: "2026-01-01T00:00:00Z",
  } as unknown as ModelVersion;
  const v2 = {
    id: "2",
    version: "v2",
    registered_at: "2026-01-02T00:00:00Z",
  } as unknown as ModelVersion;

  it("should render lineage versions with running status and aria-current", () => {
    renderWithProviders(
      <VersionLineage
        versions={[v2, v1]}
        selectedId="1"
        runningId="1"
        onSelect={vi.fn()}
      />,
      { language: "en" },
    );

    const v1Button = screen.getByRole("button", { name: /v1/i });
    expect(v1Button).toHaveAttribute("aria-current", "true");
    expect(screen.getByText(/running/i)).toBeInTheDocument();
  });

  it("should render localized running status in Vietnamese", () => {
    renderWithProviders(
      <VersionLineage
        versions={[v2, v1]}
        selectedId="1"
        runningId="1"
        onSelect={vi.fn()}
      />,
      { language: "vi" },
    );

    expect(screen.getByText(/đang chạy/i)).toBeInTheDocument();
  });

  it("should trigger onSelect when clicking a different version", async () => {
    const handleSelect = vi.fn();
    renderWithProviders(
      <VersionLineage
        versions={[v2, v1]}
        selectedId="1"
        runningId="1"
        onSelect={handleSelect}
      />,
    );

    const v2Button = screen.getByRole("button", { name: /v2/i });
    await userEvent.click(v2Button);
    expect(handleSelect).toHaveBeenCalledWith(v2.id);
  });

  it("labels a pending deletion even when the version still has a running deployment", () => {
    renderWithProviders(
      <VersionLineage
        versions={[{ ...v1, deletion_requested: true }]}
        runningId={v1.id}
        onSelect={vi.fn()}
      />,
      { language: "en" },
    );

    expect(
      screen.getByRole("button", { name: /deleting/i }),
    ).toBeInTheDocument();
  });

  it("renders 2-lane CT candidate branch and selects candidate version on click", async () => {
    const handleSelect = vi.fn();
    const candidate = {
      ...v2,
      ct_lineage: {
        run_id: "run-1",
        run_display_name: "Nightly CT",
        parent_version_id: v1.id,
        parent_version: "1",
        run_state: "awaiting_update",
        gate_status: "pass",
        gate_metric_name: "balanced_accuracy",
        gate_candidate_value: 0.84,
        gate_champion_value: 0.79,
        gate_reason: "",
      },
    } as ModelVersion;

    renderWithProviders(
      <VersionLineage
        versions={[v1, candidate]}
        selectedId={v1.id}
        runningId={v1.id}
        onSelect={handleSelect}
      />,
      { language: "en" },
    );

    expect(screen.getByText("CT")).toBeInTheDocument();
    expect(screen.getByText("Main")).toBeInTheDocument();

    const candidateButton = screen.getByRole("button", {
      name: /v2.*ct candidate/i,
    });
    await userEvent.click(candidateButton);
    expect(handleSelect).toHaveBeenCalledWith(candidate.id);
  });
});

import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import { ExecutionTimeline } from "./ExecutionTimeline";

describe("ExecutionTimeline", () => {
  it("renders step labels, timestamps, details, and failure reasons", () => {
    renderWithProviders(
      <ExecutionTimeline
        steps={[
          {
            id: "submit",
            label: "Job submitted",
            state: "completed",
            timestamp: "10:00",
          },
          {
            id: "run",
            label: "Running training script",
            state: "failed",
            reason: "OOMKilled",
          },
        ]}
      />,
    );

    expect(screen.getByText("Job submitted")).toBeVisible();
    expect(screen.getByText("10:00")).toBeVisible();
    expect(screen.getByText("Running training script")).toBeVisible();
    expect(screen.getByText("OOMKilled")).toBeVisible();
  });
});

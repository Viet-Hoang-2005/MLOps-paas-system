import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import { JobExecutionTimeline } from "./JobExecutionTimeline";

const { getTrainingJobEvents } = vi.hoisted(() => ({
  getTrainingJobEvents: vi.fn(),
}));

vi.mock("@/features/training/api/trainingApi", () => ({
  getTrainingJobEvents,
}));

describe("JobExecutionTimeline", () => {
  it("renders real lifecycle events and cold-start notice when queued", async () => {
    getTrainingJobEvents.mockResolvedValue({
      events: [
        {
          id: "ev-1",
          event_type: "job.submitted",
          message: "Submitted to Karpenter GPU pool",
          metadata: {},
          created_at: "2026-12-22T01:00:00Z",
        },
      ],
    });

    renderWithProviders(
      <JobExecutionTimeline jobId="job-1" status="queued" />,
    );

    expect(screen.getByText("Waiting for compute capacity")).toBeVisible();
    expect(await screen.findByText("job submitted")).toBeVisible();
    expect(
      screen.getByText("Submitted to Karpenter GPU pool"),
    ).toBeVisible();
  });
});

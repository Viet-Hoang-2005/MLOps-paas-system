import { describe, expect, it } from "vitest";
import { summarizeDriftRuns } from "./driftMetrics";
import type { DriftMonitoringResult } from "./types";

function makeRun(
  overrides: Partial<DriftMonitoringResult>,
): DriftMonitoringResult {
  return {
    id: "run-1",
    status: "completed",
    report_html_uri: "",
    report_json_uri: "",
    summary_uri: "",
    has_drift: false,
    drift_score: 0.05,
    summary: {},
    error_message: "",
    started_at: "2026-12-22T00:00:00Z",
    completed_at: "2026-12-22T00:01:00Z",
    created_at: "2026-12-22T00:00:00Z",
    ...overrides,
  };
}

describe("summarizeDriftRuns", () => {
  it("computes 50% across 2 completed runs while excluding failed and running runs", () => {
    const summary = summarizeDriftRuns([
      makeRun({ id: "1", status: "completed", has_drift: true }),
      makeRun({ id: "2", status: "completed", has_drift: false }),
      makeRun({ id: "3", status: "failed", has_drift: false }),
      makeRun({ id: "4", status: "running", has_drift: false }),
    ]);

    expect(summary).toEqual({
      totalRuns: 4,
      evaluatedRuns: 2,
      driftDetectedRuns: 1,
      healthyRuns: 1,
      driftRate: 50,
    });
  });

  it("returns null driftRate when no completed run has a valid drift verdict", () => {
    const summary = summarizeDriftRuns([
      makeRun({ id: "1", status: "failed", has_drift: false }),
      makeRun({ id: "2", status: "running", has_drift: false }),
      makeRun({
        id: "3",
        status: "completed",
        has_drift: null,
      }),
    ]);

    expect(summary).toEqual({
      totalRuns: 3,
      evaluatedRuns: 0,
      driftDetectedRuns: 0,
      healthyRuns: 0,
      driftRate: null,
    });
  });
});

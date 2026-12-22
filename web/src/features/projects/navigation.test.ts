import { describe, expect, it } from "vitest";
import { projectSelectionPath } from "./navigation";

describe("projectSelectionPath", () => {
  it("preserves current section and drops child resource IDs when switching project", () => {
    expect(
      projectSelectionPath(
        "/dashboard/projects/proj-a/monitoring/mon-123",
        "proj-b",
      ),
    ).toBe("/dashboard/projects/proj-b/monitoring");

    expect(
      projectSelectionPath(
        "/dashboard/projects/proj-a/monitoring/report/run-9",
        "proj-b",
      ),
    ).toBe("/dashboard/projects/proj-b/monitoring");
  });

  it("falls back to overview when switching from a non-project page and encodes IDs", () => {
    expect(projectSelectionPath("/dashboard/experiments", "proj/2")).toBe(
      "/dashboard/projects/proj%2F2/overview",
    );
  });
});

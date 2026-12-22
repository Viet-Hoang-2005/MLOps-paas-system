import { describe, expect, it } from "vitest";
import { routes } from "./paths";

describe("routes builders", () => {
  it("encodes special characters in project and resource IDs", () => {
    expect(routes.projectOverview("proj/1?a=b")).toBe(
      "/dashboard/projects/proj%2F1%3Fa%3Db/overview",
    );
    expect(routes.projectMonitoringDetail("p 1", "m/2")).toBe(
      "/dashboard/projects/p%201/monitoring/m%2F2",
    );
    expect(routes.trainingJobProject("ws 1", "job/2")).toBe(
      "/dashboard/training/workspaces/ws%201/job/job%2F2/project",
    );
    expect(routes.newMonitoring("proj&1")).toBe(
      "/dashboard/monitoring/new?projectId=proj%261",
    );
    expect(routes.newMonitoring()).toBe("/dashboard/monitoring/new");
  });
});

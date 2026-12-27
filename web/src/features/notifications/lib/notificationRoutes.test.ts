import { describe, expect, it } from "vitest";
import { getNotificationDestination } from "./notificationRoutes";
import type { NotificationItem } from "@/features/notifications/types";

describe("getNotificationDestination", () => {
  const baseNotification: NotificationItem = {
    id: "notif-1",
    title: "Test Notification",
    message: "Test message",
    type: "project",
    level: "info",
    is_read: false,
    created_at: new Date().toISOString(),
  };

  it("navigates project notifications to /dashboard/projects", () => {
    const notif: NotificationItem = {
      ...baseNotification,
      type: "project",
      link: "/dashboard/projects/proj-123/overview",
      metadata: { project_id: "proj-123" },
    };
    expect(getNotificationDestination(notif)).toBe("/dashboard/projects");
  });

  it("navigates training notifications to the workspace job snapshot", () => {
    const notif: NotificationItem = {
      ...baseNotification,
      type: "training",
      link: "/dashboard/training/workspaces/ws-123/job/job-123",
      metadata: { workspace_id: "ws-123", job_id: "job-123" },
    };
    expect(getNotificationDestination(notif)).toBe(
      "/dashboard/training/workspaces/ws-123/job/job-123",
    );
  });

  it("navigates build (packaging) notifications to /dashboard/projects/<id>/deployment (without s)", () => {
    const notif: NotificationItem = {
      ...baseNotification,
      type: "build",
      // Even if legacy link had /deployments with s
      link: "/dashboard/projects/proj-123/deployments",
    };
    expect(getNotificationDestination(notif)).toBe(
      "/dashboard/projects/proj-123/deployment",
    );
  });

  it("opens Training when an old notification has no workspace identity", () => {
    expect(
      getNotificationDestination({
        ...baseNotification,
        type: "training",
        metadata: { job_id: "job-one", project_id: "project-one" },
      }),
    ).toBe("/dashboard/training");
  });

  it("navigates deployment notifications to /dashboard/projects/<id>/deployment", () => {
    const notif: NotificationItem = {
      ...baseNotification,
      type: "deployment",
      metadata: { project_id: "proj-456" },
    };
    expect(getNotificationDestination(notif)).toBe(
      "/dashboard/projects/proj-456/deployment",
    );
  });

  it("navigates drift notifications to /dashboard/projects/<id>/monitoring", () => {
    const notif: NotificationItem = {
      ...baseNotification,
      type: "drift",
      link: "/dashboard/projects/proj-789/versions",
      metadata: { project_id: "proj-789" },
    };
    expect(getNotificationDestination(notif)).toBe(
      "/dashboard/projects/proj-789/monitoring",
    );
  });

  it("navigates alert notifications to /dashboard/projects/<id>/overview", () => {
    const notif: NotificationItem = {
      ...baseNotification,
      type: "alert",
      metadata: { project_id: "proj-alert-1" },
    };
    expect(getNotificationDestination(notif)).toBe(
      "/dashboard/projects/proj-alert-1/overview",
    );
  });

  it("falls back to generic routes when project_id is not present", () => {
    expect(
      getNotificationDestination({ ...baseNotification, type: "training" }),
    ).toBe("/dashboard/training");
    expect(
      getNotificationDestination({ ...baseNotification, type: "build" }),
    ).toBe("/dashboard/deployment");
    expect(
      getNotificationDestination({ ...baseNotification, type: "deployment" }),
    ).toBe("/dashboard/deployment");
    expect(
      getNotificationDestination({ ...baseNotification, type: "drift" }),
    ).toBe("/dashboard/monitoring");
    expect(
      getNotificationDestination({ ...baseNotification, type: "alert" }),
    ).toBe("/dashboard/overview");
  });

  it("deep-links to specific build, deployment, drift report, monitor, and CT run when IDs exist", () => {
    expect(
      getNotificationDestination({
        ...baseNotification,
        type: "build",
        metadata: { project_id: "proj-1", build_id: "build-9" },
      }),
    ).toBe("/dashboard/deployment/build/new?projectId=proj-1&buildId=build-9");

    expect(
      getNotificationDestination({
        ...baseNotification,
        type: "deployment",
        metadata: {
          project_id: "proj-1",
          build_id: "build-9",
          deployment_id: "dep-3",
        },
      }),
    ).toBe("/dashboard/deployment/run/proj-1/build-9?deploymentId=dep-3");

    expect(
      getNotificationDestination({
        ...baseNotification,
        type: "drift",
        metadata: { project_id: "proj-1", run_id: "run-77" },
      }),
    ).toBe("/dashboard/projects/proj-1/monitoring/report/run-77");

    expect(
      getNotificationDestination({
        ...baseNotification,
        type: "drift",
        metadata: { project_id: "proj-1", monitor_id: "mon-5" },
      }),
    ).toBe("/dashboard/projects/proj-1/monitoring/mon-5");

    expect(
      getNotificationDestination({
        ...baseNotification,
        type: "alert",
        metadata: { project_id: "proj-1", ct_run_id: "ct-run-4" },
      }),
    ).toBe("/dashboard/projects/proj-1/ct?tab=runs&id=ct-run-4");

    expect(
      getNotificationDestination({
        ...baseNotification,
        type: "alert",
        link: "/dashboard/projects/proj-1/ct?tab=labels",
        metadata: { project_id: "proj-1" },
      }),
    ).toBe("/dashboard/projects/proj-1/ct?tab=labels");
  });
});

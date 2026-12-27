import { routes } from "@/app/router/paths";
import {
  buildDeploymentPath,
  runDeploymentPath,
} from "@/features/deployments/navigation";
import type { NotificationItem } from "@/features/notifications/types";

const SAFE_ID = /^[a-zA-Z0-9_-]+$/;

function safeMetaId(
  metadata: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  const value = metadata?.[key];
  return typeof value === "string" && SAFE_ID.test(value) ? value : undefined;
}

/**
 * Resolves the destination URL for a given notification item based on its type.
 * Deep-links directly to specific resources when IDs exist in metadata, and
 * falls back cleanly to the scoped list page otherwise.
 */
export function getNotificationDestination(
  notification: NotificationItem,
): string {
  const metadataProjectId = safeMetaId(notification.metadata, "project_id");

  const linkProjectId = notification.link
    ? notification.link.match(/\/projects\/([a-zA-Z0-9_-]+)/)?.[1]
    : undefined;

  const projectId = metadataProjectId || linkProjectId;

  switch (notification.type) {
    case "project":
      return routes.projects;

    case "training": {
      const workspaceId = safeMetaId(notification.metadata, "workspace_id");
      const jobId = safeMetaId(notification.metadata, "job_id");
      return workspaceId && jobId
        ? routes.trainingJob(workspaceId, jobId)
        : routes.training;
    }

    case "build": {
      const buildId = safeMetaId(notification.metadata, "build_id");
      if (projectId && buildId) {
        return buildDeploymentPath({ projectId, buildId });
      }
      return projectId
        ? routes.projectDeployment(projectId)
        : routes.deployment;
    }

    case "deployment": {
      const buildId = safeMetaId(notification.metadata, "build_id");
      const deploymentId = safeMetaId(notification.metadata, "deployment_id");
      if (projectId && buildId) {
        return runDeploymentPath(projectId, buildId, deploymentId);
      }
      return projectId
        ? routes.projectDeployment(projectId)
        : routes.deployment;
    }

    case "drift": {
      const runId = safeMetaId(notification.metadata, "run_id");
      const monitorId = safeMetaId(notification.metadata, "monitor_id");
      if (projectId && runId) {
        return routes.projectMonitoringReport(projectId, runId);
      }
      if (projectId && monitorId) {
        return routes.projectMonitoringDetail(projectId, monitorId);
      }
      return projectId
        ? routes.projectMonitoring(projectId)
        : routes.monitoring;
    }

    case "alert": {
      const ctRunId = safeMetaId(notification.metadata, "ct_run_id");
      if (projectId && ctRunId) {
        return `${routes.projectCt(projectId)}?${new URLSearchParams({ tab: "runs", id: ctRunId })}`;
      }
      if (
        projectId &&
        notification.link?.startsWith(`${routes.projectCt(projectId)}?`)
      ) {
        return notification.link;
      }
      return projectId ? routes.projectOverview(projectId) : routes.overview;
    }

    default:
      if (notification.link) {
        const sanitized = notification.link.replace(
          /\/deployments\b/g,
          "/deployment",
        );
        return sanitized.startsWith("/dashboard")
          ? sanitized
          : `/dashboard${sanitized.startsWith("/") ? "" : "/"}${sanitized}`;
      }
      return routes.projects;
  }
}

import type { QueryClient } from "@tanstack/react-query";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { deploymentQueryKeys } from "@/features/deployments/queryKeys";
import { evolutionQueryKeys } from "@/features/evolution/queryKeys";
import { driftQueryKeys } from "@/features/monitoring/queryKeys";
import { notificationQueryKeys } from "@/features/notifications/queryKeys";
import { overviewQueryKeys } from "@/features/overview/queryKeys";
import { projectQueryKeys } from "./queryKeys";
import type { ModelVersion } from "@/features/evolution/types";

export function invalidateProject(client: QueryClient, id: string) {
  return Promise.all([
    client.invalidateQueries({
      queryKey: projectQueryKeys.list(),
      exact: true,
    }),
    client.invalidateQueries({
      queryKey: projectQueryKeys.detail(id),
      exact: true,
    }),
  ]);
}

export function invalidatePreview(client: QueryClient, id: string) {
  return Promise.all([
    invalidateProject(client, id),
    client.invalidateQueries({ queryKey: projectQueryKeys.preview(id) }),
    client.invalidateQueries({
      queryKey: projectQueryKeys.previewAttributes(id),
    }),
  ]);
}

export function removeProjectCache(client: QueryClient, id: string) {
  const versions = evolutionQueryKeys.versions(id);
  for (const version of client.getQueryData<ModelVersion[]>(versions) ?? []) {
    client.removeQueries({ queryKey: evolutionQueryKeys.snapshot(version.id) });
    client.removeQueries({
      queryKey: evolutionQueryKeys.referencePreview(version.id),
    });
  }
  for (const queryKey of [
    projectQueryKeys.detail(id),
    projectQueryKeys.preview(id),
    projectQueryKeys.attributes(id),
    projectQueryKeys.assets(id),
    projectQueryKeys.sources(id),
    overviewQueryKeys.projectMetrics(id),
    versions,
    deploymentQueryKeys.history(id),
    driftQueryKeys.monitors(id),
    ctQueryKeys.project(id),
  ]) {
    client.removeQueries({ queryKey });
  }
  return Promise.all([
    client.invalidateQueries({ queryKey: projectQueryKeys.list() }),
    client.invalidateQueries({ queryKey: notificationQueryKeys.all }),
    client.invalidateQueries({ queryKey: deploymentQueryKeys.deployments() }),
    client.invalidateQueries({ queryKey: deploymentQueryKeys.jobs() }),
  ]);
}

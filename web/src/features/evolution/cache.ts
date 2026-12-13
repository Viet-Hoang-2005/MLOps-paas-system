import type { QueryClient } from "@tanstack/react-query";
import { deploymentQueryKeys } from "@/features/deployments/queryKeys";
import { driftQueryKeys } from "@/features/monitoring/queryKeys";
import { invalidateProject } from "@/features/projects/cache";
import { projectQueryKeys } from "@/features/projects/queryKeys";
import type { ModelVersion } from "@/features/evolution/types";
import { evolutionQueryKeys } from "./queryKeys";

export async function cacheVersionUpdate(
  client: QueryClient,
  version: ModelVersion,
) {
  const { id, project_id: projectId } = version;
  const queryKey = evolutionQueryKeys.snapshot(id);
  await client.cancelQueries({ queryKey });
  client.setQueryData(queryKey, version);
  await Promise.all([
    invalidateProject(client, projectId),
    client.invalidateQueries({
      queryKey: evolutionQueryKeys.versions(projectId),
    }),
    client.invalidateQueries({
      queryKey: evolutionQueryKeys.referencePreview(id),
    }),
    client.invalidateQueries({
      queryKey: projectQueryKeys.source(projectId, id),
    }),
    client.invalidateQueries({
      queryKey: projectQueryKeys.runningAttributes(projectId, id),
    }),
  ]);
}

export function removeVersionCache(
  client: QueryClient,
  projectId: string,
  ids: string[],
) {
  for (const id of ids) {
    client.removeQueries({ queryKey: evolutionQueryKeys.snapshot(id) });
    client.removeQueries({ queryKey: evolutionQueryKeys.referencePreview(id) });
    client.removeQueries({ queryKey: projectQueryKeys.source(projectId, id) });
    client.removeQueries({
      queryKey: projectQueryKeys.runningAttributes(projectId, id),
    });
  }
  return Promise.all([
    invalidateProject(client, projectId),
    client.invalidateQueries({
      queryKey: deploymentQueryKeys.history(projectId),
    }),
    client.invalidateQueries({ queryKey: deploymentQueryKeys.deployments() }),
    client.invalidateQueries({ queryKey: driftQueryKeys.monitors(projectId) }),
  ]);
}

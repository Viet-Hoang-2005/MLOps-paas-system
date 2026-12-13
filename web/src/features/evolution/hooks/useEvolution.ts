import { useVersionDetail } from "@/features/evolution/hooks/useVersionDetail";
import { useProjectVersions } from "@/features/evolution/hooks/useProjectVersions";

import { useBuildHistory } from "@/features/deployments/hooks/useBuildQueries";
import { useModelProject } from "@/features/projects/hooks/useModelProject";
import { useDriftMonitoringJobs } from "@/features/monitoring/hooks/useDriftMonitoring";
import {
  registeredVersionBuild,
  runningVersionId,
  selectEvolutionVersion,
} from "@/features/evolution/evolutionState";

export function useEvolution(
  projectId: string,
  requestedId: string | null,
  onRemoved: (ids: string[]) => void,
) {
  const versions = useProjectVersions(projectId, onRemoved);
  const project = useModelProject(projectId);
  const builds = useBuildHistory(projectId);
  const monitors = useDriftMonitoringJobs(projectId);
  const runningId = runningVersionId(project.data);
  const selected = selectEvolutionVersion(
    versions.data ?? [],
    requestedId,
    runningId,
  );
  const detail = useVersionDetail(
    selected?.id ?? "",
    Boolean(selected && !selected.deletion_requested),
  );
  // Never render a response from another project, including cached detail.
  const version =
    detail.data?.project_id === projectId && detail.data.id === selected?.id
      ? detail.data
      : undefined;
  return {
    versions,
    project,
    builds,
    monitors,
    detail,
    version,
    selected,
    runningId,
    build: version
      ? builds.data?.find(
          (build) =>
            build.project_id === projectId && build.version_id === version.id,
        )
      : undefined,
    deployableBuild: version
      ? registeredVersionBuild(builds.data ?? [], version)
      : undefined,
    loading: versions.isLoading || project.isLoading,
    error: versions.error || project.error,
    refresh: () =>
      Promise.all([
        versions.refetch(),
        project.refetch(),
        builds.refetch(),
        detail.isEnabled ? detail.refetch() : Promise.resolve(),
        monitors.refetch(),
      ]),
  };
}

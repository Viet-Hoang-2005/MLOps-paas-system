import { isDeployableBuild } from "@/features/deployments/deploymentEligibility";
import { useBuildHistory } from "@/features/deployments/hooks/useBuildQueries";
import {
  buildDeploymentPath,
  runDeploymentPath,
} from "@/features/deployments/navigation";
import type { ModelProject } from "@/features/projects/types";

export function useProjectServingDestination(
  model: ModelProject,
  preferredBuildId?: string,
  enabled = true,
) {
  const history = useBuildHistory(enabled ? model.id : undefined);
  const builds = (history.data ?? []).filter((build) =>
    isDeployableBuild(build, model.id),
  );
  const deployable =
    (preferredBuildId
      ? builds.find((build) => build.id === preferredBuildId)
      : undefined) ??
    builds.find((build) => build.version_id === model.latest_version_id) ??
    builds[0];

  return {
    deployable,
    isLoading: history.isLoading,
    destination: deployable
      ? runDeploymentPath(model.id, deployable.id)
      : buildDeploymentPath({ projectId: model.id }),
    mode: deployable ? ("deploy" as const) : ("build" as const),
  };
}

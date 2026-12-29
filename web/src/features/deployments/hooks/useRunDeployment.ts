import { invalidateProject } from "@/features/projects/cache";
import { deploymentQueryKeys } from "@/features/deployments/queryKeys";
import { projectQueryKeys } from "@/features/projects/queryKeys";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { deployBuild } from "@/features/deployments/api/deploymentApi";
import {
  deploymentMatchesBuild,
  isDeployableBuild,
  projectDeploymentBlocked,
} from "@/features/deployments/deploymentEligibility";
import { useModelProject } from "@/features/projects/hooks/useModelProject";
import {
  useBuild,
  useBuildHistory,
} from "@/features/deployments/hooks/useBuildQueries";
import {
  useDeployment,
  useDeployments,
} from "@/features/deployments/hooks/useDeploymentQueries";

export function useRunDeployment(
  projectId: string,
  buildId: string,
  deploymentId: string | null,
) {
  const { t } = useTranslation("deployments");
  const client = useQueryClient();
  const build = useBuild(buildId);
  const project = useModelProject(projectId);
  const history = useBuildHistory(projectId);
  const attempts = useDeployments();
  const requested = useDeployment(deploymentId);
  const selected = deploymentId
    ? requested.data
    : attempts.data?.find((item) => item.build_id === buildId);
  const selectedId = selected?.id;
  const selectedStatus = selected?.status;
  useEffect(() => {
    if (
      selectedId &&
      selectedStatus &&
      ["succeeded", "failed", "stopped", "unconfirmed"].includes(selectedStatus)
    ) {
      // Overview intentionally stops health polling without Running. A deploy
      // result must therefore refresh its pointer, even on the first deployment.
      void Promise.all([
        invalidateProject(client, projectId),
        client.invalidateQueries({
          queryKey: deploymentQueryKeys.deployments(),
        }),
        client.invalidateQueries({
          queryKey: deploymentQueryKeys.history(projectId),
        }),
      ]);
    }
  }, [client, projectId, selectedId, selectedStatus]);
  const mismatch = Boolean(
    (build.data && build.data.project_id !== projectId) ||
    (build.data && selected && !deploymentMatchesBuild(selected, build.data)),
  );
  const error =
    build.error ||
    project.error ||
    history.error ||
    attempts.error ||
    requested.error;
  const loading =
    build.isPending ||
    project.isPending ||
    history.isPending ||
    attempts.isPending ||
    Boolean(deploymentId && requested.isPending);
  const eligible =
    isDeployableBuild(build.data, projectId) &&
    project.data?.deletion_state === "active";
  const busy = projectDeploymentBlocked(
    attempts.data ?? [],
    history.data ?? [],
    selected,
  );
  const running = Boolean(
    build.data?.version_id &&
    project.data?.active_endpoint?.version_id === build.data.version_id &&
    project.data.active_endpoint.deployment_status === "succeeded",
  );
  const canDeploy =
    eligible && !loading && !error && !mismatch && !busy && !running;
  const deploy = useMutation({
    mutationFn: (displayName?: string) => {
      if (!canDeploy) throw new Error(t("workflow.runNotEligible"));
      return deployBuild(buildId, displayName);
    },
    onSuccess: async (result) => {
      client.setQueryData(deploymentQueryKeys.deployment(result.id), result);
      await Promise.all([
        client.invalidateQueries({
          queryKey: deploymentQueryKeys.deployments(),
        }),
        client.invalidateQueries({
          queryKey: deploymentQueryKeys.history(projectId),
        }),
        client.invalidateQueries({
          queryKey: projectQueryKeys.detail(projectId),
        }),
      ]);
    },
  });
  return {
    build,
    project,
    history,
    selected,
    mismatch,
    error,
    loading,
    eligible,
    busy,
    running,
    canDeploy,
    deploy,
  };
}

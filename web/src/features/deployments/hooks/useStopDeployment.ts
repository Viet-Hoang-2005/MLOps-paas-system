import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { stopDeployment } from "@/features/deployments/api/deploymentApi";
import { deploymentQueryKeys } from "@/features/deployments/queryKeys";
import { deploymentDetailOptions } from "@/features/deployments/queryOptions";
import { invalidateProject } from "@/features/projects/cache";
import { getApiErrorMessage } from "@/shared/api/errors";
import { toast } from "@/shared/lib/toastStore";

export function useStopDeployment(projectId: string, activeId?: string) {
  const { t } = useTranslation("deployments");
  const client = useQueryClient();
  const [confirmedId, setConfirmedId] = useState<string>();
  const mutation = useMutation({
    mutationFn: (id: string) => stopDeployment(id),
    onSuccess: async (result) => {
      client.setQueryData(deploymentQueryKeys.deployment(result.id), result);
      await Promise.all([
        invalidateProject(client, projectId),
        client.invalidateQueries({
          queryKey: deploymentQueryKeys.deployments(),
        }),
        client.invalidateQueries({
          queryKey: deploymentQueryKeys.history(projectId),
        }),
      ]);
    },
    onError: (error) =>
      toast.error(
        getApiErrorMessage(error, t("workflow.stopDeploymentFailed")),
      ),
  });
  const requested = useQuery({
    ...deploymentDetailOptions(mutation.data?.id ?? ""),
    enabled: Boolean(mutation.data?.id && !mutation.data.stopped_at),
    refetchInterval: ({ state }) => (state.data?.stopped_at ? false : 2000),
  });
  const deployment = requested.data ?? mutation.data;
  const stopping =
    mutation.isPending ||
    Boolean(deployment?.status === "stopped" && !deployment.stopped_at);
  const dialog = {
    open: Boolean(confirmedId && confirmedId === activeId),
    title: t("workflow.stopDeploymentTitle"),
    description: t("workflow.stopDeploymentDescription"),
    confirmText: t("workflow.stopDeployment"),
    tone: "danger" as const,
    onCancel: () => setConfirmedId(undefined),
    onConfirm: () => {
      setConfirmedId(undefined);
      if (confirmedId && confirmedId === activeId && !stopping) {
        mutation.mutate(confirmedId);
      }
    },
  };
  const openDialog = useCallback(() => setConfirmedId(activeId), [activeId]);
  return {
    deployment,
    stopping,
    dialog,
    openDialog,
  };
}

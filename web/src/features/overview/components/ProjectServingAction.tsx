import { Play, Square } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { isDeployableBuild } from "@/features/deployments/deploymentEligibility";
import { useBuildHistory } from "@/features/deployments/hooks/useBuildQueries";
import { useStopDeployment } from "@/features/deployments/hooks/useStopDeployment";
import { runDeploymentPath } from "@/features/deployments/navigation";
import type { ModelProject } from "@/features/projects/types";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Button } from "@/shared/components/ui/Button";

export function ProjectServingAction({ model }: { model: ModelProject }) {
  const { t } = useTranslation("overview");
  const activeId =
    model.active_endpoint?.deployment_status === "succeeded"
      ? model.active_endpoint.deployment_id
      : undefined;
  const stop = useStopDeployment(model.id, activeId);
  const history = useBuildHistory(activeId ? undefined : model.id);
  const builds = (history.data ?? []).filter((build) =>
    isDeployableBuild(build, model.id),
  );
  const deployable =
    builds.find((build) => build.id === stop.deployment?.build_id) ??
    builds.find((build) => build.version_id === model.latest_version_id) ??
    builds[0];

  if (model.deletion_state !== "active") return null;
  if (activeId || stop.stopping) {
    return (
      <>
        <Button
          size="sm"
          variant="danger"
          icon={<Square className="h-4 w-4" />}
          loading={stop.stopping}
          onClick={stop.openDialog}
        >
          {t(
            stop.stopping
              ? "workflow.stoppingDeployment"
              : "workflow.stopDeployment",
          )}
        </Button>
        <ConfirmDialog {...stop.dialog} />
      </>
    );
  }
  if (!deployable) return null;
  return (
    <Button size="sm" asChild icon={<Play className="h-4 w-4" />}>
      <Link to={runDeploymentPath(model.id, deployable.id)}>
        {t("workflow.openRunDeployment")}
      </Link>
    </Button>
  );
}

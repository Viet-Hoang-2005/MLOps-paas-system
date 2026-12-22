import { Box, Play, Square } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useStopDeployment } from "@/features/deployments/hooks/useStopDeployment";
import { useProjectServingDestination } from "@/features/overview/hooks/useProjectServingDestination";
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
  const target = useProjectServingDestination(
    model,
    stop.deployment?.build_id,
    !activeId && model.deletion_state === "active",
  );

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
  if (target.isLoading) return null;
  return (
    <Button
      size="sm"
      asChild
      icon={
        target.mode === "deploy" ? (
          <Play className="h-4 w-4" />
        ) : (
          <Box className="h-4 w-4" />
        )
      }
    >
      <Link to={target.destination}>
        {t(
          target.mode === "deploy"
            ? "workflow.openRunDeployment"
            : "workflow.buildImage",
        )}
      </Link>
    </Button>
  );
}

import { useProjectServingDestination } from "@/features/overview/hooks/useProjectServingDestination";
import { ModelPredictionsTesting } from "@/features/overview/components/ModelPredictionsTesting";
import { ModelEndpoint } from "@/features/overview/components/ModelEndpoint";
import { ModelStatusLine } from "@/features/overview/components/ModelStatusLine";
import { ResourceUsageChart } from "@/features/overview/components/ResourceUsageChart";
import type { ModelProject } from "@/features/projects/types";
import { Button } from "@/shared/components/ui/Button";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Box, Play } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

export interface DeploymentOverviewPageProps {
  model: ModelProject;
  modelId: string;
  hasRunning: boolean;
  healthUnavailable?: boolean;
}

export function DeploymentOverviewPage({
  model,
  modelId,
  hasRunning,
  healthUnavailable = false,
}: DeploymentOverviewPageProps) {
  const { t } = useTranslation("overview");
  const { t: tCommon } = useTranslation("common");
  const target = useProjectServingDestination(
    model,
    undefined,
    !hasRunning && model.deletion_state === "active",
  );

  if (!hasRunning) {
    return (
      <Placeholder
        title={tCommon("navigation.deployment")}
        description={`${t("workflow.noRunning")} ${t("workflow.healthNotChecked")}`}
        icon={<Box className="h-6 w-6" />}
        action={
          model.deletion_state === "active" && !target.isLoading ? (
            <Button
              size="md"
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
          ) : undefined
        }
      />
    );
  }

  return (
    <div role="tabpanel" className="space-y-6">
      <ModelEndpoint model={model} />
      <ModelStatusLine model={model} healthUnavailable={healthUnavailable} />
      <ResourceUsageChart
        projectId={modelId}
        deploymentId={model.active_endpoint?.deployment_id ?? ""}
      />
      <ModelPredictionsTesting
        key={model.active_endpoint?.id ?? model.id}
        model={model}
      />
    </div>
  );
}

export default DeploymentOverviewPage;

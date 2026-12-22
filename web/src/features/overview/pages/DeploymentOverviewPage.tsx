import { routes } from "@/app/router/paths";
import { useProjectServingDestination } from "@/features/overview/hooks/useProjectServingDestination";
import { ModelStatusLine } from "@/features/overview/components/ModelStatusLine";
import type { ModelProject } from "@/features/projects/types";
import { InfoItem } from "@/shared/components/data-display/InfoItem";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Title } from "@/shared/components/layout/Title";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { formatDateTime } from "@/shared/i18n/formatters";
import {
  Box,
  GitBranch,
  LineChart,
  Play,
  RefreshCw,
  Settings2,
} from "lucide-react";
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
  const { t, i18n } = useTranslation("overview");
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
    <div role="tabpanel" className="flex flex-col gap-page">
      <ModelStatusLine model={model} healthUnavailable={healthUnavailable} />

      <Card as="section" padding="lg" className="flex flex-col gap-section">
        <Title
          title={t("workflow.modelStatus")}
          description={
            model.active_endpoint?.last_checked_at
              ? t("workflow.healthLastChecked", {
                  time: formatDateTime(
                    model.active_endpoint.last_checked_at,
                    i18n.language,
                  ),
                })
              : undefined
          }
        />
        <div className="grid grid-cols-1 gap-group sm:grid-cols-2 lg:grid-cols-4">
          <InfoItem
            label={t("workflow.version")}
            value={
              model.active_endpoint?.version_number ||
              model.running_version_number ||
              "—"
            }
          />
          <InfoItem
            label={tCommon("fields.flavor")}
            value={model.flavor || "—"}
          />
          <InfoItem
            label={tCommon("fields.accessMode")}
            value={tCommon(`fields.${model.access_mode}`)}
          />
          <InfoItem
            label={t("workflow.updatedAt")}
            value={formatDateTime(model.updated_at, i18n.language)}
          />
        </div>
      </Card>

      <Card as="section" padding="lg" className="flex flex-col gap-section">
        <Title
          title={t("workflow.quickLinksTitle")}
          description={t("workflow.quickLinksDesc")}
        />
        <div className="flex flex-wrap gap-group">
          <Button
            asChild
            size="sm"
            variant="secondary"
            icon={<GitBranch className="h-4 w-4" />}
          >
            <Link to={routes.projectEvolution(modelId)}>
              {t("workflow.viewModelVersions")}
            </Link>
          </Button>
          <Button
            asChild
            size="sm"
            variant="secondary"
            icon={<LineChart className="h-4 w-4" />}
          >
            <Link to={routes.projectMonitoring(modelId)}>
              {t("workflow.viewMonitoring")}
            </Link>
          </Button>
          <Button
            asChild
            size="sm"
            variant="secondary"
            icon={<RefreshCw className="h-4 w-4" />}
          >
            <Link to={routes.projectCt(modelId)}>
              {t("workflow.viewCt")}
            </Link>
          </Button>
          <Button
            asChild
            size="sm"
            variant="secondary"
            icon={<Settings2 className="h-4 w-4" />}
          >
            <Link to={routes.projectSettings(modelId)}>
              {t("workflow.viewSettings")}
            </Link>
          </Button>
        </div>
      </Card>
    </div>
  );
}

export default DeploymentOverviewPage;

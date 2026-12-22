import { routes } from "@/app/router/paths";
import { ModelEndpoint } from "@/features/overview/components/ModelEndpoint";
import { ModelPredictionsTesting } from "@/features/overview/components/ModelPredictionsTesting";
import { ProjectServingAction } from "@/features/overview/components/ProjectServingAction";
import { ResourceUsageChart } from "@/features/overview/components/ResourceUsageChart";
import { RuntimeLogsPanel } from "@/features/overview/components/RuntimeLogsPanel";
import { DeploymentOverviewPage } from "@/features/overview/pages/DeploymentOverviewPage";
import { useModelProject } from "@/features/projects/hooks/useModelProject";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Callout } from "@/shared/components/feedback/Callout";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageTabs } from "@/shared/components/layout/PageTabs";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { ModelStatusBadge } from "@/shared/components/ui/ModelStatusBadge";
import {
  Activity,
  Box,
  FlaskConical,
  Link2,
  Settings2,
  Terminal,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Link,
  Navigate,
  useParams,
  useSearchParams,
} from "react-router-dom";

const overviewTabs = [
  "overview",
  "endpoints",
  "test",
  "metrics",
  "logs",
] as const;
type OverviewTab = (typeof overviewTabs)[number];

export default function ProjectOverviewPage() {
  const { modelId = "" } = useParams();
  const { t } = useTranslation("overview");
  const { t: tCommon } = useTranslation("common");
  const [params, setParams] = useSearchParams();
  const rawTab = params.get("tab");

  const project = useModelProject(modelId);
  const model = project.data;
  const hasRunning = Boolean(
    model &&
      model.active_endpoint?.deployment_status === "succeeded" &&
      model.deletion_state !== "deleting",
  );
  const deploymentId = model?.active_endpoint?.deployment_id ?? "";

  if (
    rawTab === "attributes" ||
    rawTab === "code" ||
    rawTab === "data"
  ) {
    if (model && !model.latest_version_id) {
      return (
        <Navigate to={routes.projectSettings(modelId, "preview")} replace />
      );
    }
    return (
      <Navigate
        to={`${routes.projectEvolution(modelId)}?tab=${rawTab}`}
        replace
      />
    );
  }

  const tab: OverviewTab =
    rawTab === "deployment" || rawTab === "information"
      ? "overview"
      : (overviewTabs.find((item) => item === rawTab) ?? "overview");

  if (project.isError && !model) {
    return (
      <div className="flex flex-1 flex-col space-y-6">
        <PageHeader title={t("pageTitle")} />
        <Placeholder
          variant="error"
          description={getApiErrorMessage(project.error, t("workflow.failed"))}
          onRetry={() => void project.refetch()}
        />
      </div>
    );
  }

  if (!model) {
    return (
      <div className="flex flex-1 flex-col space-y-6">
        <PageHeader title={t("pageTitle")} />
        <Placeholder>
          <Loading size="lg" text={tCommon("statuses.loading")} />
        </Placeholder>
      </div>
    );
  }

  return (
    <div className="flex w-full flex-1 flex-col space-y-6">
      <PageHeader title={t("pageTitle")} />

      <Card as="section" padding="lg" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-style-page-title text-color-foreground">
                {model.name}
              </h2>
              <ModelStatusBadge
                deletionState={model.deletion_state}
                lifecycleStatus={model.lifecycle_status}
              />
              {model.flavor && <Badge variant="neutral">{model.flavor}</Badge>}
              <Badge variant={model.access_mode === "private" ? "info" : "success"}>
                {tCommon(`fields.${model.access_mode}`)}
              </Badge>
            </div>
            <p className="text-color-muted-foreground">
              {model.description || tCommon("fields.noDescription")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ProjectServingAction key={model.id} model={model} />
            <Button
              size="sm"
              variant="secondary"
              asChild
              icon={<Settings2 className="h-4 w-4" />}
            >
              <Link to={routes.projectSettings(modelId)}>
                {t("workflow.projectSettings")}
              </Link>
            </Button>
          </div>
        </div>
        {model.deletion_state === "delete_failed" && (
          <Callout
            variant="danger"
            description={`${t("workflow.deletionFailed")} ${model.deletion_error ?? ""}`.trim()}
          />
        )}
      </Card>

      <PageTabs
        bordered
        tabs={[
          {
            label: t("workflow.tabs.overview"),
            icon: Box,
            isActive: tab === "overview",
            onClick: () => setParams({ tab: "overview" }),
          },
          {
            label: t("workflow.tabs.endpoints"),
            icon: Link2,
            isActive: tab === "endpoints",
            onClick: () => setParams({ tab: "endpoints" }),
          },
          {
            label: t("workflow.tabs.test"),
            icon: FlaskConical,
            isActive: tab === "test",
            onClick: () => setParams({ tab: "test" }),
          },
          {
            label: t("workflow.tabs.metrics"),
            icon: Activity,
            isActive: tab === "metrics",
            onClick: () => setParams({ tab: "metrics" }),
          },
          {
            label: t("workflow.tabs.logs"),
            icon: Terminal,
            isActive: tab === "logs",
            onClick: () => setParams({ tab: "logs" }),
          },
        ]}
      />

      {tab === "overview" && (
        <DeploymentOverviewPage
          model={model}
          modelId={modelId}
          hasRunning={hasRunning}
          healthUnavailable={project.isError}
        />
      )}

      {tab === "endpoints" &&
        (hasRunning ? (
          <ModelEndpoint model={model} />
        ) : (
          <Placeholder
            icon={<Link2 className="h-6 w-6" />}
            title={t("workflow.tabs.endpoints")}
            description={t("workflow.noEndpointsRunning")}
          />
        ))}

      {tab === "test" &&
        (hasRunning ? (
          <ModelPredictionsTesting
            key={model.active_endpoint?.id ?? model.id}
            model={model}
          />
        ) : (
          <Placeholder
            icon={<FlaskConical className="h-6 w-6" />}
            title={t("workflow.tabs.test")}
            description={t("workflow.noTestRunning")}
          />
        ))}

      {tab === "metrics" &&
        (hasRunning && deploymentId ? (
          <ResourceUsageChart projectId={modelId} deploymentId={deploymentId} />
        ) : (
          <Placeholder
            icon={<Activity className="h-6 w-6" />}
            title={t("workflow.tabs.metrics")}
            description={t("workflow.noMetricsRunning")}
          />
        ))}

      {tab === "logs" &&
        (hasRunning && deploymentId ? (
          <RuntimeLogsPanel deploymentId={deploymentId} />
        ) : (
          <Placeholder
            icon={<Terminal className="h-6 w-6" />}
            title={t("workflow.tabs.logs")}
            description={t("workflow.noLogsRunning")}
          />
        ))}
    </div>
  );
}

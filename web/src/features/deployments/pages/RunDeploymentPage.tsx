import { routes } from "@/app/router/paths";
import { RouteFallback } from "@/app/router/RouteFallback";
import { deploymentStatuses } from "@/features/deployments/buildHistoryStatus";
import { useRunDeployment } from "@/features/deployments/hooks/useRunDeployment";
import { useStopDeployment } from "@/features/deployments/hooks/useStopDeployment";
import {
  buildDeploymentPath,
  runDeploymentPath,
} from "@/features/deployments/navigation";
import { getApiErrorMessage } from "@/shared/api/errors";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import {
  ExecutionTimeline,
  type ExecutionTimelineStep,
} from "@/shared/components/feedback/ExecutionTimeline";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Callout } from "@/shared/components/feedback/Callout";
import { Card, CardSummary } from "@/shared/components/ui/Card";
import { MetricGrid } from "@/shared/components/layout/MetricGrid";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { TerminalViewer } from "@/shared/components/viewers/TerminalViewer";
import { useRuntimeLogStream } from "@/shared/hooks/useRuntimeLogStream";
import { Play, Square } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";

export default function RunDeploymentPage() {
  const { projectId = "", buildId = "" } = useParams();
  return (
    <RunDeploymentContent
      key={`${projectId}:${buildId}`}
      projectId={projectId}
      buildId={buildId}
    />
  );
}

function RunDeploymentContent({
  projectId,
  buildId,
}: {
  projectId: string;
  buildId: string;
}) {
  const { t } = useTranslation("deployments");
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const run = useRunDeployment(projectId, buildId, params.get("deploymentId"));
  const breadcrumbs = [
    {
      label: t("navigation.deployment", { ns: "common" }),
      to: projectId ? routes.projectDeployment(projectId) : routes.deployment,
    },
    {
      label: t("workflow.runDeployment"),
    },
  ];
  const activeId = run.running
    ? run.project.data?.active_endpoint?.deployment_id
    : undefined;
  const viewingActiveAttempt = Boolean(
    activeId && (!run.selected || run.selected.id === activeId),
  );
  const viewingHistoricalAttempt = Boolean(
    activeId && run.selected && run.selected.id !== activeId,
  );
  const stop = useStopDeployment(
    projectId,
    viewingActiveAttempt ? activeId : undefined,
  );
  const stopping =
    stop.stopping ||
    (!activeId &&
      run.selected?.status === "stopped" &&
      run.selected.stopped_at === null);
  const logs = useRuntimeLogStream({
    source:
      run.eligible && !run.mismatch && run.selected
        ? { kind: "deployment", id: run.selected.id }
        : null,
    terminalStatuses: ["succeeded", "failed", "stopped", "unconfirmed"],
  });
  const attemptStatus =
    deploymentStatuses[run.selected?.status ?? "not_deployed"];
  const attemptLabel = stopping
    ? t("workflow.stoppingDeployment")
    : t(attemptStatus.label);
  const attemptTone = stopping ? "warning" : attemptStatus.tone;
  const error = run.error || run.deploy.error;
  const isDeploySuccess = Boolean(
    !stopping && (run.running || run.selected?.status === "succeeded"),
  );
  const modelLifecycleStatus = run.project.data?.lifecycle_status;
  const modelStatusTone =
    modelLifecycleStatus === "running"
      ? "success"
      : modelLifecycleStatus === "registered"
        ? "info"
        : "neutral";
  if (run.loading && !run.build.data) return <RouteFallback />;
  if (run.build.data?.registration_status === "registering") {
    return (
      <PageStack>
        <PageHeader
        title={t("workflow.runDeployment")}
        breadcrumbs={breadcrumbs}
        back
      />
        <Callout
          variant="info"
          title={t("workflow.registering")}
          description={t("workflow.registrationInProgress")}
          action={
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                navigate(buildDeploymentPath({ projectId, buildId }))
              }
            >
              {t("workflow.openBuild")}
            </Button>
          }
        />
      </PageStack>
    );
  }
  if (run.mismatch || run.error || (!run.loading && !run.eligible)) {
    return (
      <PageStack>
        <PageHeader
        title={t("workflow.runDeployment")}
        breadcrumbs={breadcrumbs}
        back
      />
        <Callout
          variant="danger"
          title={
            run.build.data?.registration_error
              ? t("workflow.registrationFailed")
              : t("workflow.runNotEligible")
          }
          description={
            run.error
              ? getApiErrorMessage(run.error, t("workflow.notFound"))
              : run.mismatch
                ? t("workflow.invalidBuildProject")
                : run.build.data?.registration_error
                  ? run.build.data.registration_error
                  : t("workflow.registeredBuildRequired")
          }
          action={
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                navigate(buildDeploymentPath({ projectId, buildId }))
              }
            >
              {t("workflow.openBuild")}
            </Button>
          }
        />
      </PageStack>
    );
  }
  const deploymentSteps: ExecutionTimelineStep[] = [
    {
      id: "build",
      label: t("workflow.buildStatus"),
      state:
        run.build.data?.status === "ready"
          ? "completed"
          : run.build.data?.status === "failed"
            ? "failed"
            : "active",
      detail: run.build.data?.image_uri || undefined,
    },
    {
      id: "register",
      label: t("workflow.registrationStatus"),
      state:
        run.build.data?.registration_status === "registered"
          ? "completed"
          : run.build.data?.registration_status === "failed"
            ? "failed"
            : "pending",
    },
    {
      id: "deploy",
      label: t("workflow.deploymentStatus"),
      state:
        run.selected?.status === "succeeded"
          ? "completed"
          : run.selected?.status === "failed"
            ? "failed"
            : run.selected?.status === "deploying" ||
                run.selected?.status === "pending"
              ? "active"
              : "pending",
      reason: run.selected?.error_message || undefined,
    },
  ];

  return (
    <PageStack fillHeight className="min-h-full w-full">
      <PageHeader
        title={t("workflow.runDeployment")}
        breadcrumbs={breadcrumbs}
        actions={buildId ? <ResourceId value={buildId} /> : undefined}
        back
      />
      <ConfirmDialog {...stop.dialog} />

      <MetricGrid>
        <CardSummary
          label={t("workflow.modelName")}
          value={run.project.data?.name || "-"}
        />
        <CardSummary
          label={t("workflow.frameworkFlavor")}
          value={run.build.data?.flavor || run.project.data?.flavor || "-"}
        />
        <CardSummary
          label={t("workflow.modelStatus")}
          value={
            <Badge variant={modelStatusTone}>
              {modelLifecycleStatus
                ? t(`workflow.${modelLifecycleStatus}`, {
                    defaultValue: modelLifecycleStatus,
                  })
                : "-"}
            </Badge>
          }
        />
        <CardSummary
          label={t("workflow.deploymentStatus")}
          value={
            <Badge variant={attemptTone}>{attemptLabel}</Badge>
          }
        />
      </MetricGrid>

      <Card padding="md">
        <ExecutionTimeline steps={deploymentSteps} />
      </Card>

      {viewingHistoricalAttempt && activeId && (
        <Callout
          variant="warning"
          title={t("workflow.viewingHistoricalAttemptTitle")}
          description={t("workflow.viewingHistoricalAttemptDesc")}
          action={
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                navigate(runDeploymentPath(projectId, buildId, activeId))
              }
            >
              {t("workflow.openActiveDeployment")}
            </Button>
          }
        />
      )}

      {(run.selected?.status === "pending" ||
        run.selected?.status === "deploying") &&
        logs.logs.length === 0 && (
          <Callout
            variant="info"
            title={t("workflow.coldStartTitle")}
            description={t("workflow.coldStartDesc")}
          />
        )}

      <div className="flex flex-col gap-section">
        <TerminalViewer
          bodyClassName="h-96 max-h-[45vh] min-h-72"
          logs={logs.logs}
          badge={
            <Badge variant={attemptTone}>{attemptLabel}</Badge>
          }
          actionButtons={
            viewingActiveAttempt || stopping
              ? [
                  {
                    label: t(
                      stopping
                        ? "workflow.stoppingDeployment"
                        : "workflow.stopDeployment",
                    ),
                    icon: <Square className="h-4 w-4" />,
                    type: "danger",
                    loading: stopping,
                    disabled: stopping,
                    onClick: stop.openDialog,
                  },
                ]
              : [
                  {
                    label: t("workflow.deploy"),
                    icon: <Play className="h-4 w-4" />,
                    type: "primary",
                    loading:
                      run.deploy.isPending ||
                      Boolean(
                        run.selected &&
                        ["pending", "deploying"].includes(run.selected.status),
                      ),
                    disabled: !run.canDeploy || run.deploy.isPending,
                    onClick: () =>
                      run.deploy.mutate(undefined, {
                        onSuccess: (deployment) => {
                          void navigate(
                            runDeploymentPath(
                              projectId,
                              buildId,
                              deployment.id,
                            ),
                            { replace: true },
                          );
                        },
                      }),
                  },
                ]
          }
        />
        {run.busy && run.selected?.status !== "unconfirmed" && (
          <Callout
            variant="info"
            title={t("workflow.deploymentStatus")}
            description={t("workflow.deploymentBusyHint")}
          />
        )}
        {run.running && !stopping && (
          <Callout
            variant="success"
            title={t("workflow.running")}
            description={t("workflow.deploySucceeded")}
          />
        )}
        {run.selected?.status === "unconfirmed" && (
          <Callout
            variant="warning"
            title={t("workflow.deployUnconfirmed")}
            description={t("workflow.unconfirmedHint")}
          />
        )}
        {run.selected && run.selected.status === "failed" && (
          <Callout
            variant="danger"
            title={t(attemptStatus.label)}
            description={
              run.selected.error_message || t("workflow.deployFailed")
            }
          />
        )}
        {error && (
          <Callout
            variant="danger"
            title={t("workflow.deployFailed")}
            description={getApiErrorMessage(error, t("workflow.deployFailed"))}
          />
        )}
        {logs.error && (
          <Callout
            variant="warning"
            title={t("workflow.logsUnavailable")}
            description={logs.error}
          />
        )}
      </div>
      <div className="grid grid-cols-2 gap-4">
        <Button
          type="button"
          variant="secondary"
          fullWidth
          onClick={() => navigate(buildDeploymentPath({ projectId, buildId }))}
        >
          {t("workflow.back")}
        </Button>
        <Button
          type="button"
          variant="primary"
          fullWidth
          disabled={!isDeploySuccess}
          onClick={() =>
            navigate(`/dashboard/projects/${projectId}/deployment`)
          }
        >
          {t("workflow.finish")}
        </Button>
      </div>
    </PageStack>
  );
}

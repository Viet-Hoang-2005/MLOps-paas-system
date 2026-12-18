import { RouteFallback } from "@/app/router/RouteFallback";
import {
  buildDeploymentPath,
  runDeploymentPath,
} from "@/features/deployments/navigation";
import { isDeployableBuild } from "@/features/deployments/deploymentEligibility";
import {
  canDeleteBuild,
  canRebuild,
  isBuildImageMissing,
} from "@/features/deployments/buildActions";
import {
  buildStatuses,
  deploymentStatuses,
  getBuildDeploymentStatus,
  matchesBuildStatus,
  registrationStatuses,
} from "@/features/deployments/buildHistoryStatus";
import { useBuildActions } from "@/features/deployments/hooks/useBuildActions";
import { useBuildHistory } from "@/features/deployments/hooks/useBuildQueries";
import { useDeployments } from "@/features/deployments/hooks/useDeploymentQueries";
import { useModelProject } from "@/features/projects/hooks/useModelProject";
import { routes } from "@/app/router/paths";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { useModelSelection } from "@/features/projects/hooks/useModelSelection";
import type { Build } from "@/features/deployments/types";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Callout } from "@/shared/components/feedback/Callout";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { Select, type SelectOption } from "@/shared/components/ui/Select";
import { Table } from "@/shared/components/data-display/Table";
import { formatDateTime } from "@/shared/i18n/formatters";
import type { ColumnDef } from "@tanstack/react-table";
import { Box, Play, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, useNavigate, useParams } from "react-router-dom";

export default function DeploymentPage() {
  const { modelId } = useParams();
  const { t, i18n } = useTranslation("deployments");
  const { t: tCommon } = useTranslation("common");
  const { selectedModel, loading: isModelLoading } = useModelSelection();
  const navigate = useNavigate();
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const builds = useBuildHistory(modelId);
  const deployments = useDeployments();
  const project = useModelProject(modelId);
  const { rebuild, remove } = useBuildActions(modelId);
  const [action, setAction] = useState<{
    kind: "rebuild" | "delete";
    build: Build;
  } | null>(null);
  const actionPending = rebuild.isPending || remove.isPending;
  const confirmAction = () => {
    if (!action || actionPending) return;
    if (action.kind === "delete") {
      remove.mutate(action.build.id, { onSuccess: () => setAction(null) });
    } else {
      rebuild.mutate(action.build.id, {
        onSuccess: (build) => {
          setAction(null);
          navigate(
            buildDeploymentPath({
              projectId: build.project_id,
              buildId: build.id,
            }),
          );
        },
      });
    }
  };
  const columns: ColumnDef<Build>[] = [
    {
      accessorKey: "id",
      header: t("workflow.buildId"),
      cell: ({ row }) => (
        <Button
          variant="link"
          size="inline"
          onClick={() =>
            navigate(
              buildDeploymentPath({
                projectId: row.original.project_id,
                buildId: row.original.id,
              }),
            )
          }
        >
          {row.original.id}
        </Button>
      ),
    },
    {
      accessorKey: "created_at",
      header: t("workflow.builtAt"),
      cell: ({ row }) => (
        <span className="text-color-muted-foreground">
          {formatDateTime(row.original.created_at, i18n.language)}
        </span>
      ),
    },
    {
      id: "source",
      header: t("workflow.sourceType"),
      cell: ({ row }) =>
        t(row.original.source_job_id ? "workflow.trained" : "workflow.preview"),
    },
    {
      accessorKey: "status",
      header: t("workflow.buildStatus"),
      cell: ({ row }) => {
        if (isBuildImageMissing(row.original)) {
          return (
            <Badge variant="warning">{t("workflow.buildImageMissing")}</Badge>
          );
        }
        const status = buildStatuses[row.original.status];
        return <Badge variant={status.tone}>{t(status.label)}</Badge>;
      },
    },
    {
      accessorKey: "registration_status",
      header: t("workflow.registrationStatus"),
      cell: ({ row }) => {
        const status = registrationStatuses[row.original.registration_status];
        return <Badge variant={status.tone}>{t(status.label)}</Badge>;
      },
    },
    {
      id: "deployment_status",
      header: t("workflow.deploymentStatus"),
      accessorFn: (build) =>
        deployments.data
          ? getBuildDeploymentStatus(build.id, deployments.data)
          : undefined,
      cell: ({ row }) => {
        if (deployments.isError) {
          return (
            <Badge variant="warning">
              {t("workflow.deploymentStatusUnavailable")}
            </Badge>
          );
        }
        if (!deployments.data) {
          return <Badge>{t("statuses.loading", { ns: "common" })}</Badge>;
        }
        const status =
          deploymentStatuses[
            getBuildDeploymentStatus(row.original.id, deployments.data)
          ];
        return <Badge variant={status.tone}>{t(status.label)}</Badge>;
      },
    },
    {
      id: "actions",
      header: t("fields.actions", { ns: "common" }),
      enableSorting: false,
      cell: ({ row }) => {
        const build = row.original;
        const registered =
          Boolean(build.version_id) ||
          ["registering", "registered"].includes(build.registration_status);
        return (
          <div className="flex flex-wrap items-center gap-1">
            {isDeployableBuild(build, build.project_id) && (
              <Button
                size="icon"
                variant="ghost"
                icon={<Play className="h-4 w-4" />}
                title={t("workflow.openRunDeployment")}
                aria-label={t("workflow.openRunDeployment")}
                onClick={() =>
                  navigate(runDeploymentPath(build.project_id, build.id))
                }
              />
            )}
            <Button
              size="icon"
              variant="ghost"
              icon={<RotateCcw className="h-4 w-4" />}
              disabled={actionPending || !canRebuild(build)}
              title={t("workflow.rebuild")}
              aria-label={t("workflow.rebuildLabel", { id: build.id })}
              onClick={() => {
                rebuild.reset();
                remove.reset();
                setAction({ kind: "rebuild", build });
              }}
            />
            <Button
              size="icon"
              variant="ghost"
              icon={<Trash2 className="h-4 w-4" />}
              className="text-color-danger hover:text-color-danger-hover"
              loading={build.deletion_state === "deleting"}
              disabled={actionPending || !canDeleteBuild(build)}
              title={
                registered
                  ? t("workflow.registeredBuildProtected")
                  : t("workflow.deleteBuild")
              }
              aria-label={t("workflow.deleteBuildLabel", { id: build.id })}
              onClick={() => {
                rebuild.reset();
                remove.reset();
                setAction({ kind: "delete", build });
              }}
            />
            {build.deletion_state === "deleting" && (
              <Badge variant="warning">{t("workflow.deletingBuild")}</Badge>
            )}
            {build.deletion_state === "delete_failed" && (
              <Badge variant="danger">{t("workflow.deleteBuildFailed")}</Badge>
            )}
          </div>
        );
      },
    },
  ];

  const statusOptions = useMemo<SelectOption[]>(
    () => [
      { value: "all", label: t("workflow.allBuildStatuses") },
      ...Object.entries(buildStatuses).map(([value, status]) => ({
        value,
        label: t(status.label),
      })),
    ],
    [t],
  );

  const filteredBuilds = useMemo(() => {
    const list = builds.data ?? [];
    return list.filter((build) => matchesBuildStatus(build, statusFilter));
  }, [builds.data, statusFilter]);

  if (!modelId) {
    if (isModelLoading) return <RouteFallback />;
    if (selectedModel) {
      return (
        <Navigate
          to={`/dashboard/projects/${selectedModel.id}/deployment`}
          replace
        />
      );
    }
    return (
      <div className="flex w-full flex-1 flex-col space-y-6">
        <PageHeader
          title={t("workflow.deploymentModel")}
          actions={<ProjectPageSelect />}
        />
        <Placeholder
          title={t("workflow.deploymentModel")}
          description={t("workflow.noProjectDeployment")}
          icon={<Box className="h-6 w-6" />}
          additional={tCommon("modelSelector.empty")}
          action={
            <Button
              size="md"
              icon={<Plus className="h-4 w-4" />}
              onClick={() => navigate(routes.newProject)}
            >
              {tCommon("actions.newProject")}
            </Button>
          }
        />
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <PageHeader
        title={t("workflow.deploymentModel")}
        actions={<ProjectPageSelect />}
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="w-full sm:w-60">
          <Select
            size="md"
            className="text-style-body"
            value={statusFilter}
            onChange={setStatusFilter}
            options={statusOptions}
            placeholder={t("workflow.filterBuildStatus")}
          />
        </div>
        <Button
          size="md"
          icon={<Plus className="h-4 w-4" />}
          onClick={() => navigate(buildDeploymentPath())}
        >
          {t("workflow.deployTheModel")}
        </Button>
      </div>

      {(builds.error || project.error) && (
        <Callout
          variant="danger"
          description={getApiErrorMessage(
            builds.error || project.error,
            t("workflow.failed"),
          )}
        />
      )}
      <Table
        columns={columns}
        data={filteredBuilds}
        loading={builds.isLoading}
      />
      {Boolean(rebuild.error || remove.error) && !action && (
        <Callout
          variant="danger"
          description={getApiErrorMessage(
            rebuild.error || remove.error,
            t("workflow.buildActionFailed"),
          )}
        />
      )}
      <ConfirmDialog
        open={Boolean(action)}
        title={t(
          action?.kind === "delete"
            ? "workflow.deleteBuildTitle"
            : "workflow.rebuildTitle",
        )}
        description={
          <div className="space-y-3">
            <p>
              {t(
                action?.kind === "delete"
                  ? "workflow.deleteBuildDescription"
                  : "workflow.rebuildDescription",
                { id: action?.build.id },
              )}
            </p>
            {Boolean(rebuild.error || remove.error) && (
              <Callout
                variant="danger"
                description={getApiErrorMessage(
                  rebuild.error || remove.error,
                  t("workflow.buildActionFailed"),
                )}
              />
            )}
          </div>
        }
        confirmText={
          action?.kind === "delete"
            ? t("workflow.deleteBuild")
            : t("workflow.rebuild")
        }
        tone={action?.kind === "delete" ? "danger" : "default"}
        loading={actionPending}
        onConfirm={confirmAction}
        onCancel={() => {
          if (!actionPending) setAction(null);
        }}
      />
    </div>
  );
}
import { ProjectPageSelect } from "@/features/projects/components/ProjectPageSelect";

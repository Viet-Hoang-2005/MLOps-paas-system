import { routes } from "@/app/router/paths";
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
  matchesBuildStatus,
  registrationStatuses,
} from "@/features/deployments/buildHistoryStatus";
import {
  useBuildActions,
  useRenameDeployment,
} from "@/features/deployments/hooks/useBuildActions";
import { useBuildHistory } from "@/features/deployments/hooks/useBuildQueries";
import { useDeleteDeployment } from "@/features/deployments/hooks/useDeleteDeployment";
import { useDeployments } from "@/features/deployments/hooks/useDeploymentQueries";
import { useStopDeployment } from "@/features/deployments/hooks/useStopDeployment";
import { ProjectPageSelect } from "@/features/projects/components/ProjectPageSelect";
import { useModelProject } from "@/features/projects/hooks/useModelProject";
import type { Build, Deployment } from "@/features/deployments/types";
import { getApiErrorMessage } from "@/shared/api/errors";
import { EditableResourceName } from "@/shared/components/data-display/EditableResourceName";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { Table } from "@/shared/components/data-display/Table";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { FilterBar } from "@/shared/components/layout/FilterBar";
import { Inline } from "@/shared/components/layout/Inline";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { Stack } from "@/shared/components/layout/Stack";
import { PageTabs } from "@/shared/components/layout/PageTabs";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Input } from "@/shared/components/ui/Input";
import { Select, type SelectOption } from "@/shared/components/ui/Select";
import { StatusBadge } from "@/shared/components/ui/StatusBadge";
import { formatDateTime, formatDuration } from "@/shared/i18n/formatters";
import {
  defaultDisplayName,
  formatResourceLabel,
} from "@/shared/lib/resourceName";
import { toast } from "@/shared/lib/toastStore";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Box,
  Layers,
  Play,
  Plus,
  RotateCcw,
  Search,
  Square,
  Terminal,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";

function deploymentDurationSeconds(deployment: Deployment): number | null {
  if (!deployment.deployed_at) return null;
  const start = new Date(deployment.deployed_at).getTime();
  if (Number.isNaN(start)) return null;
  const end = deployment.stopped_at
    ? new Date(deployment.stopped_at).getTime()
    : deployment.status === "succeeded"
      ? Date.now()
      : NaN;
  if (Number.isNaN(end) || end < start) return null;
  return (end - start) / 1000;
}

export default function DeploymentPage() {
  const { modelId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const { t, i18n } = useTranslation("deployments");
  const { t: tCommon } = useTranslation("common");
  const navigate = useNavigate();

  const [buildStatusFilter, setBuildStatusFilter] = useState<string>("all");
  const [buildSearch, setBuildSearch] = useState<string>("");
  const [deployStatusFilter, setDeployStatusFilter] = useState<string>("all");
  const [deploySearch, setDeploySearch] = useState<string>("");

  const builds = useBuildHistory(modelId);
  const deployments = useDeployments();
  const project = useModelProject(modelId);
  const { rebuild, remove, rename: renameBuildMutation } =
    useBuildActions(modelId);
  const renameDeploymentMutation = useRenameDeployment(modelId);

  const activeEndpoint =
    project.data?.active_endpoint?.deployment_status === "succeeded"
      ? project.data.active_endpoint
      : undefined;
  const stop = useStopDeployment(modelId, activeEndpoint?.deployment_id);
  const deleteDeployment = useDeleteDeployment(modelId);
  const [deletingDeployment, setDeletingDeployment] =
    useState<Deployment | null>(null);

  const [action, setAction] = useState<{
    kind: "rebuild" | "delete";
    build: Build;
  } | null>(null);
  const actionPending =
    rebuild.isPending || remove.isPending || deleteDeployment.isPending;

  const projectBuilds = useMemo(() => builds.data ?? [], [builds.data]);
  const buildById = useMemo(
    () => new Map(projectBuilds.map((item) => [item.id, item])),
    [projectBuilds],
  );
  const projectDeployments = useMemo(
    () =>
      (deployments.data ?? []).filter((item) => buildById.has(item.build_id)),
    [buildById, deployments.data],
  );

  const deployableLatest = useMemo(() => {
    const eligible = projectBuilds.filter((build) =>
      isDeployableBuild(build, modelId),
    );
    return (
      eligible.find(
        (build) => build.version_id === project.data?.latest_version_id,
      ) ?? eligible[0]
    );
  }, [modelId, project.data?.latest_version_id, projectBuilds]);

  const rawTab = params.get("tab");
  const tab: "deployments" | "builds" =
    rawTab === "deployments" || rawTab === "builds"
      ? rawTab
      : projectDeployments.length > 0
        ? "deployments"
        : "builds";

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

  const {
    isPending: renameDeploymentPending,
    mutateAsync: renameDeploymentAsync,
  } = renameDeploymentMutation;
  const {
    isPending: renameBuildPending,
    mutateAsync: renameBuildAsync,
  } = renameBuildMutation;
  const { reset: resetRebuild } = rebuild;
  const { reset: resetRemove } = remove;
  const { reset: resetDeleteDeployment } = deleteDeployment;
  const { stopping: stopStopping, openDialog: openStopDialog } = stop;
  const activeDeploymentId = activeEndpoint?.deployment_id;

  const deploymentColumns = useMemo<ColumnDef<Deployment>[]>(
    () => [
      {
        accessorKey: "display_name",
        header: t("workflow.name"),
        cell: ({ row }) => {
          const item = row.original;
          const name = item.display_name || defaultDisplayName("deploy", item.id);
          return (
            <EditableResourceName
              mode="popover"
              name={name}
              isDefaultName={item.is_default_name ?? !item.display_name}
              to={runDeploymentPath(modelId, item.build_id, item.id)}
              isPending={renameDeploymentPending}
              onSave={async (nextName) => {
                await renameDeploymentAsync({
                  id: item.id,
                  displayName: nextName,
                });
                toast.success(t("workflow.deploymentNameUpdated"));
              }}
            />
          );
        },
      },
    {
      accessorKey: "id",
      header: t("workflow.deploymentId"),
      cell: ({ row }) => (
        <ResourceId value={row.original.id} maxLength={8} />
      ),
    },
    {
      id: "version",
      header: t("workflow.version"),
      cell: ({ row }) => {
        const build = buildById.get(row.original.build_id);
        return (
          <span className="font-mono text-style-body-strong text-color-foreground">
            {build?.version_number ? `v${build.version_number}` : "—"}
          </span>
        );
      },
    },
    {
      accessorKey: "build_id",
      header: t("workflow.buildId"),
      cell: ({ row }) => (
        <ResourceId value={row.original.build_id} maxLength={8} />
      ),
    },
    {
      accessorKey: "status",
      header: t("workflow.deploymentStatus"),
      cell: ({ row }) => {
        const meta = deploymentStatuses[row.original.status];
        return (
          <StatusBadge
            status={row.original.status}
            label={meta ? t(meta.label) : row.original.status}
          />
        );
      },
    },
    {
      accessorKey: "deployed_at",
      header: t("workflow.startedAt"),
      cell: ({ row }) => (
        <span className="text-color-muted-foreground">
          {row.original.deployed_at
            ? formatDateTime(row.original.deployed_at, i18n.language)
            : "—"}
        </span>
      ),
    },
    {
      id: "duration",
      header: t("workflow.duration"),
      cell: ({ row }) => (
        <span className="font-mono text-color-muted-foreground">
          {formatDuration(deploymentDurationSeconds(row.original))}
        </span>
      ),
    },
    {
      id: "actions",
      header: tCommon("fields.actions"),
      enableSorting: false,
      cell: ({ row }) => {
        const item = row.original;
        const isActive = activeDeploymentId === item.id;
        return (
          <div className="flex flex-wrap items-center gap-1">
            {isActive ? (
              <Button
                size="icon"
                variant="ghost"
                icon={<Square className="h-4 w-4" />}
                loading={stopStopping}
                disabled={actionPending || stopStopping}
                title={t(
                  stopStopping
                    ? "workflow.stoppingDeployment"
                    : "workflow.stopDeployment",
                )}
                aria-label={t(
                  stopStopping
                    ? "workflow.stoppingDeployment"
                    : "workflow.stopDeployment",
                )}
                onClick={openStopDialog}
              />
            ) : (
              <Button
                size="icon"
                variant="ghost"
                icon={<Play className="h-4 w-4" />}
                disabled={actionPending}
                title={t(
                  item.status === "stopped"
                    ? "workflow.redeploy"
                    : "workflow.openRunDeployment",
                )}
                aria-label={t(
                  item.status === "stopped"
                    ? "workflow.redeploy"
                    : "workflow.openRunDeployment",
                )}
                onClick={() =>
                  navigate(runDeploymentPath(modelId, item.build_id, item.id))
                }
              />
            )}
            <Button
              size="icon"
              variant="ghost"
              icon={<Terminal className="h-4 w-4" />}
              title={t("workflow.openLogsInOverview")}
              aria-label={t("workflow.openLogsInOverview")}
              onClick={() =>
                navigate(`${routes.projectOverview(modelId)}?tab=logs`)
              }
            />
            <Button
              size="icon"
              variant="ghost"
              icon={<Trash2 className="h-4 w-4" />}
              className="text-color-danger hover:text-color-danger-hover"
              disabled={actionPending}
              title={t("workflow.deleteDeployment")}
              aria-label={t("workflow.deleteDeploymentLabel", { id: item.id })}
              onClick={() => {
                resetDeleteDeployment();
                setDeletingDeployment(item);
              }}
            />
          </div>
        );
      },
    },
    ],
    [
      actionPending,
      activeDeploymentId,
      buildById,
      i18n.language,
      modelId,
      navigate,
      openStopDialog,
      renameDeploymentAsync,
      renameDeploymentPending,
      resetDeleteDeployment,
      stopStopping,
      t,
      tCommon,
    ],
  );

  const buildColumns = useMemo<ColumnDef<Build>[]>(
    () => [
      {
        accessorKey: "display_name",
        header: t("workflow.name"),
        cell: ({ row }) => {
          const build = row.original;
          const name =
            build.display_name || defaultDisplayName("build", build.id);
          return (
            <EditableResourceName
              mode="popover"
              name={name}
              isDefaultName={build.is_default_name ?? !build.display_name}
              editable={build.deletion_state === "active"}
              to={buildDeploymentPath({
                projectId: build.project_id,
                buildId: build.id,
              })}
              isPending={renameBuildPending}
              onSave={async (nextName) => {
                await renameBuildAsync({
                  id: build.id,
                  displayName: nextName,
                });
                toast.success(t("workflow.buildNameUpdated"));
              }}
            />
          );
        },
      },
    {
      accessorKey: "id",
      header: t("workflow.buildId"),
      cell: ({ row }) => (
        <ResourceId value={row.original.id} maxLength={8} />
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
      id: "actions",
      header: tCommon("fields.actions"),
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
                resetRebuild();
                resetRemove();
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
                resetRebuild();
                resetRemove();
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
    ],
    [
      actionPending,
      i18n.language,
      navigate,
      renameBuildAsync,
      renameBuildPending,
      resetRebuild,
      resetRemove,
      t,
      tCommon,
    ],
  );

  const buildStatusOptions = useMemo<SelectOption[]>(
    () => [
      { value: "all", label: t("workflow.allBuildStatuses") },
      ...Object.entries(buildStatuses).map(([value, status]) => ({
        value,
        label: t(status.label),
      })),
    ],
    [t],
  );

  const deployStatusOptions = useMemo<SelectOption[]>(
    () => [
      { value: "all", label: t("workflow.allDeploymentStatuses") },
      ...(
        ["succeeded", "deploying", "pending", "stopped", "failed", "unconfirmed"] as const
      ).map((value) => ({
        value,
        label: t(deploymentStatuses[value].label),
      })),
    ],
    [t],
  );

  const filteredBuilds = useMemo(() => {
    const query = buildSearch.trim().toLowerCase();
    return projectBuilds.filter((build) => {
      if (!matchesBuildStatus(build, buildStatusFilter)) return false;
      if (!query) return true;
      return (
        build.id.toLowerCase().includes(query) ||
        (build.display_name ?? "").toLowerCase().includes(query)
      );
    });
  }, [projectBuilds, buildStatusFilter, buildSearch]);

  const filteredDeployments = useMemo(() => {
    const query = deploySearch.trim().toLowerCase();
    return projectDeployments.filter((item) => {
      if (deployStatusFilter !== "all" && item.status !== deployStatusFilter) {
        return false;
      }
      if (!query) return true;
      const build = buildById.get(item.build_id);
      return (
        item.id.toLowerCase().includes(query) ||
        (item.display_name ?? "").toLowerCase().includes(query) ||
        item.build_id.toLowerCase().includes(query) ||
        (build?.display_name ?? item.build_display_name ?? "")
          .toLowerCase()
          .includes(query)
      );
    });
  }, [projectDeployments, deployStatusFilter, deploySearch, buildById]);

  const deploymentActions = (
    <Inline wrap>
      <Button
        size="md"
        variant="primary"
        icon={<Plus className="h-4 w-4" />}
        disabled={project.data?.deletion_state !== "active"}
        onClick={() => navigate(buildDeploymentPath({ projectId: modelId }))}
      >
        {t("workflow.build")}
      </Button>
      {deployableLatest && (
        <Button
          size="md"
          variant="primary"
          icon={<Play className="h-4 w-4" />}
          disabled={project.data?.deletion_state !== "active"}
          onClick={() =>
            navigate(runDeploymentPath(modelId, deployableLatest.id))
          }
        >
          {t("workflow.deployLatest")}
        </Button>
      )}
    </Inline>
  );

  return (
    <PageStack>
      <PageHeader
        title={t("workflow.deploymentModel")}
        description={t("pageDescription")}
        actions={<ProjectPageSelect />}
      />

      <ConfirmDialog {...stop.dialog} />

      <PageTabs
        bordered
        tabs={[
          {
            label: t("workflow.tabs.builds"),
            icon: Layers,
            isActive: tab === "builds",
            onClick: () => setParams({ tab: "builds" }),
          },
          {
            label: t("workflow.tabs.deployments"),
            icon: Box,
            isActive: tab === "deployments",
            onClick: () => setParams({ tab: "deployments" }),
          },
        ]}
      />

      {tab === "deployments" && (
        <Stack>
          <FilterBar
            hasActiveFilters={
              deployStatusFilter !== "all" || Boolean(deploySearch.trim())
            }
            onReset={() => {
              setDeployStatusFilter("all");
              setDeploySearch("");
            }}
            actions={deploymentActions}
          >
            <div className="w-full sm:w-64">
              <Input
                size="md"
                icon={<Search className="h-4 w-4" />}
                aria-label={t("workflow.searchPlaceholder")}
                placeholder={t("workflow.searchPlaceholder")}
                value={deploySearch}
                onChange={(event) => setDeploySearch(event.target.value)}
              />
            </div>
            <div className="w-full sm:w-60">
              <Select
                size="md"
                aria-label={t("workflow.filterDeploymentStatus")}
                value={deployStatusFilter}
                onChange={setDeployStatusFilter}
                options={deployStatusOptions}
              />
            </div>
          </FilterBar>

          {(deployments.isError || deleteDeployment.error) && (
            <Callout
              variant="danger"
              description={getApiErrorMessage(
                deleteDeployment.error || deployments.error,
                deleteDeployment.error
                  ? t("workflow.deleteDeploymentFailed")
                  : t("workflow.deploymentStatusUnavailable"),
              )}
            />
          )}

          <Table
            columns={deploymentColumns}
            data={filteredDeployments}
            getRowId={(row) => row.id}
            loading={deployments.isLoading || builds.isLoading}
            emptyMessage={t("workflow.noDeployments")}
          />
        </Stack>
      )}

      {tab === "builds" && (
        <Stack>
          <FilterBar
            hasActiveFilters={
              buildStatusFilter !== "all" || Boolean(buildSearch.trim())
            }
            onReset={() => {
              setBuildStatusFilter("all");
              setBuildSearch("");
            }}
            actions={deploymentActions}
          >
            <div className="w-full sm:w-64">
              <Input
                size="md"
                icon={<Search className="h-4 w-4" />}
                aria-label={t("workflow.searchPlaceholder")}
                placeholder={t("workflow.searchPlaceholder")}
                value={buildSearch}
                onChange={(event) => setBuildSearch(event.target.value)}
              />
            </div>
            <div className="w-full sm:w-60">
              <Select
                size="md"
                aria-label={t("workflow.filterBuildStatus")}
                value={buildStatusFilter}
                onChange={setBuildStatusFilter}
                options={buildStatusOptions}
              />
            </div>
          </FilterBar>

          {(rebuild.error || remove.error || builds.error) && (
            <Callout
              variant="danger"
              description={getApiErrorMessage(
                rebuild.error || remove.error || builds.error,
                t("workflow.buildActionFailed"),
              )}
            />
          )}

          <Table
            columns={buildColumns}
            data={filteredBuilds}
            getRowId={(row) => row.id}
            loading={builds.isLoading}
            emptyMessage={t("workflow.noBuilds")}
          />
        </Stack>
      )}

      <ConfirmDialog
        open={Boolean(action)}
        title={
          action?.kind === "delete"
            ? t("workflow.deleteBuildTitle")
            : t("workflow.rebuildTitle")
        }
        description={
          action
            ? t(
                action.kind === "delete"
                  ? "workflow.deleteBuildDescription"
                  : "workflow.rebuildDescription",
                {
                  id: formatResourceLabel(
                    action.build.display_name ?? "",
                    action.build.id,
                  ),
                },
              )
            : ""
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

      <ConfirmDialog
        open={Boolean(deletingDeployment)}
        title={t("workflow.deleteDeploymentTitle")}
        description={
          deletingDeployment
            ? t("workflow.deleteDeploymentDescription", {
                id: formatResourceLabel(
                  deletingDeployment.display_name ?? "",
                  deletingDeployment.id,
                ),
              })
            : ""
        }
        confirmText={t("workflow.deleteDeployment")}
        tone="danger"
        loading={deleteDeployment.isPending}
        onConfirm={() => {
          if (!deletingDeployment || deleteDeployment.isPending) return;
          deleteDeployment.mutate(deletingDeployment.id, {
            onSuccess: () => setDeletingDeployment(null),
          });
        }}
        onCancel={() => {
          if (!deleteDeployment.isPending) setDeletingDeployment(null);
        }}
      />
    </PageStack>
  );
}

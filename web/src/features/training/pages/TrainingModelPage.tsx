import { routes } from "@/app/router/paths";
import { useTrainingJobsList } from "@/features/training/hooks/useTrainingJobsList";
import {
  useRenameTrainingJob,
  useRenameTrainingWorkspace,
} from "@/features/training/hooks/useRenameTraining";
import {
  useTrainingWorkspaces,
  useTrainingWorkspaceActions,
} from "@/features/training/hooks/useTrainingWorkspaces";
import { useProjectList } from "@/features/projects/hooks/useModelProjects";
import type { TrainingJob } from "@/features/training/types";
import { type TrainingWorkspace } from "@/features/training/workspaceTypes";
import { getApiErrorMessage } from "@/shared/api/errors";
import { EditableResourceName } from "@/shared/components/data-display/EditableResourceName";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { Table } from "@/shared/components/data-display/Table";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { FilterBar } from "@/shared/components/layout/FilterBar";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { PageTabs } from "@/shared/components/layout/PageTabs";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Input } from "@/shared/components/ui/Input";
import { Select } from "@/shared/components/ui/Select";
import { StatusBadge } from "@/shared/components/ui/StatusBadge";
import { formatDateTime, formatDuration } from "@/shared/i18n/formatters";
import {
  formatResourceLabel,
  shortenResourceId,
} from "@/shared/lib/resourceName";
import { toast } from "@/shared/lib/toastStore";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Cpu,
  Eye,
  FolderCode,
  Link2,
  ListChecks,
  Play,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";

export default function TrainingModelPage() {
  const { t, i18n } = useTranslation("training");
  const { t: tCommon } = useTranslation("common");
  const { modelId } = useParams<{ modelId?: string }>();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();

  const tab: "workspaces" | "jobs" =
    params.get("tab") === "jobs" ? "jobs" : "workspaces";

  const [unscopedProject, setUnscopedProject] = useState<"all" | "unassigned">(
    "all",
  );
  const project = modelId ?? unscopedProject;
  const handleProjectChange = useCallback(
    (nextProject: string) => {
      const search = tab === "jobs" ? "?tab=jobs" : "";
      if (nextProject === "all" || nextProject === "unassigned") {
        setUnscopedProject(nextProject);
        if (modelId) navigate(`${routes.training}${search}`);
        return;
      }
      setUnscopedProject("all");
      navigate(`${routes.projectTraining(nextProject)}${search}`);
    },
    [modelId, navigate, tab],
  );

  const [workspaceStatus, setWorkspaceStatus] = useState("all");
  const [workspaceSearch, setWorkspaceSearch] = useState("");
  const [jobStatus, setJobStatus] = useState("all");
  const [jobSearch, setJobSearch] = useState("");
  const [computeFilter, setComputeFilter] = useState<"all" | "cpu" | "gpu">(
    "all",
  );
  const [deleting, setDeleting] = useState<TrainingWorkspace | null>(null);
  const [busy, setBusy] = useState(false);

  const renameWorkspace = useRenameTrainingWorkspace();
  const renameJob = useRenameTrainingJob();

  const { create, remove, refresh, clear } = useTrainingWorkspaceActions(
    (workspace) => {
      void navigate(routes.trainingWorkspace(workspace.id));
    },
    (error) => toast.error(getApiErrorMessage(error, t("studio.failed"))),
  );

  const projects = useProjectList();
  const workspacesQuery = useTrainingWorkspaces(project);
  const jobsQuery = useTrainingJobsList(tab === "jobs");

  const projectNameMap = useMemo(
    () =>
      new Map(
        (projects.data?.models ?? []).map((item) => [item.id, item.name]),
      ),
    [projects.data?.models],
  );

  const open = useCallback(
    (id: string, run = false) =>
      navigate(
        `${routes.trainingWorkspace(id)}${run ? "?focus=terminal" : ""}`,
      ),
    [navigate],
  );

  const workspaceColumns = useMemo<ColumnDef<TrainingWorkspace>[]>(
    () => [
      {
        accessorKey: "display_name",
        header: t("workspaceHistory.name"),
        cell: ({ row }) => {
          const ws = row.original;
          const displayName =
            ws.display_name || `workspace-${shortenResourceId(ws.id)}`;
          return (
            <EditableResourceName
              name={displayName}
              isDefaultName={ws.is_default_name ?? true}
              editable={ws.status !== "deleting"}
              isPending={
                renameWorkspace.isPending &&
                renameWorkspace.variables?.id === ws.id
              }
              mode="popover"
              to={routes.trainingWorkspace(ws.id)}
              onSave={async (nextName) => {
                await renameWorkspace.mutateAsync({
                  id: ws.id,
                  displayName: nextName,
                });
                toast.success(t("studio.workspaceNameUpdated"));
              }}
            />
          );
        },
      },
      {
        accessorKey: "id",
        header: t("workspaceHistory.workspaceId"),
        cell: ({ row }) => <ResourceId value={row.original.id} />,
      },
      { accessorKey: "job_count", header: t("workspaceHistory.title") },
      {
        accessorKey: "status",
        header: t("workspaceHistory.workspaceStatus"),
        cell: ({ row }) => (
          <StatusBadge
            status={row.original.status}
            label={t("workspaceHistory.states." + row.original.status)}
          />
        ),
      },
      {
        accessorKey: "created_at",
        header: tCommon("fields.createdAt"),
        cell: ({ row }) =>
          <span className="text-style-body text-muted-foreground">
            {formatDateTime(row.original.created_at, i18n.language)}
          </span>,
      },
      {
        accessorKey: "updated_at",
        header: t("workspaceHistory.updatedAt"),
        cell: ({ row }) =>
          <span className="text-style-body text-muted-foreground">
            {formatDateTime(row.original.updated_at, i18n.language)}
          </span>,
      },
      {
        id: "actions",
        header: tCommon("fields.actions"),
        cell: ({ row }) => (
          <div className="flex gap-2">
            <Button
              size="icon"
              variant="ghost"
              icon={<Eye className="h-4 w-4" />}
              aria-label={t("workspaceHistory.view")}
              onClick={() => open(row.original.id)}
            />
            <Button
              size="icon"
              variant="ghost"
              icon={<Play className="h-4 w-4" />}
              disabled={row.original.status !== "ready"}
              aria-label={t("studio.run")}
              onClick={() => open(row.original.id, true)}
            />
            <span
              title={t(
                row.original.job_count > 0
                  ? "workspaceHistory.deleteWorkspaceBlocked"
                  : "workspaceHistory.deleteWorkspace",
              )}
            >
              <Button
                size="icon"
                variant="ghost"
                icon={<Trash2 className="h-4 w-4" />}
                className="text-color-danger hover:text-color-danger-hover"
                disabled={
                  row.original.status === "deleting" ||
                  row.original.job_count > 0
                }
                aria-label={t(
                  row.original.job_count > 0
                    ? "workspaceHistory.deleteWorkspaceBlocked"
                    : "workspaceHistory.deleteWorkspace",
                )}
                onClick={() => setDeleting(row.original)}
              />
            </span>
          </div>
        ),
      },
    ],
    [t, tCommon, i18n.language, open, renameWorkspace],
  );

  const filteredWorkspaces = useMemo(() => {
    const query = workspaceSearch.trim().toLowerCase();
    return (workspacesQuery.data?.workspaces ?? []).filter((row) => {
      if (workspaceStatus !== "all" && row.status !== workspaceStatus) {
        return false;
      }
      if (!query) return true;
      const name = (
        row.display_name || `workspace-${shortenResourceId(row.id)}`
      ).toLowerCase();
      return (
        name.includes(query) ||
        row.id.toLowerCase().includes(query) ||
        row.id.replace(/-/g, "").toLowerCase().startsWith(query.replace(/-/g, ""))
      );
    });
  }, [workspaceSearch, workspaceStatus, workspacesQuery.data?.workspaces]);

  const filteredJobs = useMemo(() => {
    const list = jobsQuery.data?.training_jobs ?? [];
    const query = jobSearch.trim().toLowerCase();
    return list.filter((job) => {
      if (project === "unassigned") {
        if (job.project_id) return false;
      } else if (project !== "all" && job.project_id !== project) {
        return false;
      }
      if (jobStatus !== "all" && job.status !== jobStatus) return false;
      const isGpu = job.accelerator_type === "gpu";
      if (computeFilter === "gpu" && !isGpu) return false;
      if (computeFilter === "cpu" && isGpu) return false;
      if (query) {
        const name = (
          job.display_name || `training-${shortenResourceId(job.id)}`
        ).toLowerCase();
        const match =
          name.includes(query) ||
          job.id.toLowerCase().includes(query) ||
          job.id
            .replace(/-/g, "")
            .toLowerCase()
            .startsWith(query.replace(/-/g, ""));
        if (!match) return false;
      }
      return true;
    });
  }, [computeFilter, jobSearch, jobStatus, jobsQuery.data?.training_jobs, project]);

  const jobColumns = useMemo<ColumnDef<TrainingJob>[]>(
    () => [
      {
        accessorKey: "display_name",
        header: t("workspaceHistory.name"),
        cell: ({ row }) => {
          const job = row.original;
          const displayName =
            job.display_name || `training-${shortenResourceId(job.id)}`;
          return (
            <EditableResourceName
              name={displayName}
              isDefaultName={job.is_default_name ?? true}
              editable={!job.deletion_pending}
              isPending={
                renameJob.isPending && renameJob.variables?.id === job.id
              }
              mode="popover"
              to={routes.trainingJob(job.workspace_id, job.id)}
              onSave={async (nextName) => {
                await renameJob.mutateAsync({
                  id: job.id,
                  displayName: nextName,
                });
                toast.success(t("studio.jobNameUpdated"));
              }}
            />
          );
        },
      },
      {
        accessorKey: "id",
        header: t("workspaceHistory.jobId"),
        cell: ({ row }) => <ResourceId value={row.original.id} />,
      },
      {
        accessorKey: "workspace_id",
        header: t("workspaceHistory.workspaceId"),
        cell: ({ row }) => <ResourceId value={row.original.workspace_id} />,
      },
      {
        id: "project",
        header: t("workspaceHistory.project"),
        cell: ({ row }) => {
          const name =
            row.original.project_name ||
            (row.original.project_id
              ? projectNameMap.get(row.original.project_id)
              : null);
          return (
            <span className="text-color-foreground">{name || "—"}</span>
          );
        },
      },
      {
        id: "compute",
        header: t("workspaceHistory.compute"),
        cell: ({ row }) => {
          const isGpu = row.original.accelerator_type === "gpu";
          return (
            <Badge variant={isGpu ? "info" : "neutral"}>
              <Cpu className="h-3 w-3" />
              {isGpu
                ? row.original.accelerator_model
                  ? row.original.accelerator_model.toUpperCase()
                  : t("studio.gpu")
                : t("workspaceHistory.computeCpu")}
            </Badge>
          );
        },
      },
      {
        accessorKey: "status",
        header: t("workspaceHistory.status"),
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        accessorKey: "runtime_seconds",
        header: t("workspaceHistory.duration"),
        cell: ({ row }) => (
          <span className="text-style-body text-color-muted-foreground">
            {formatDuration(row.original.runtime_seconds)}
          </span>
        ),
      },
      {
        accessorKey: "created_at",
        header: t("workspaceHistory.trainingAt"),
        cell: ({ row }) => (
          <span className="text-style-body text-color-muted-foreground">
            {formatDateTime(row.original.created_at, i18n.language)}
          </span>
        ),
      },
      {
        id: "actions",
        header: tCommon("fields.actions"),
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex items-center gap-1">
            <Button
              asChild
              size="icon"
              variant="ghost"
              icon={<Eye className="h-4 w-4" />}
              aria-label={t("workspaceHistory.view")}
              title={t("workspaceHistory.view")}
            >
              <Link
                to={routes.trainingJob(
                  row.original.workspace_id,
                  row.original.id,
                )}
              />
            </Button>
            {row.original.status === "completed" &&
              row.original.output_available &&
              !row.original.deletion_pending && (
                <Button
                  asChild
                  size="icon"
                  variant="ghost"
                  icon={<Link2 className="h-4 w-4" />}
                  aria-label={t("studio.assignProject")}
                  title={t("studio.assignProject")}
                >
                  <Link
                    to={routes.trainingJobProject(
                      row.original.workspace_id,
                      row.original.id,
                    )}
                  />
                </Button>
              )}
          </div>
        ),
      },
    ],
    [i18n.language, projectNameMap, renameJob, t, tCommon],
  );

  return (
    <PageStack>
      <PageHeader
        title={t("title")}
        description={t("pageDescription")}
        actions={
          <div className="flex items-center gap-2">
            {project !== "all" && (
              <Button
                size="sm"
                variant="ghost"
                icon={<X className="h-4 w-4" />}
                onClick={() => handleProjectChange("all")}
              >
                {t("workspaceHistory.clearProjectFilter")}
              </Button>
            )}
            <div className="w-60 shrink-0">
              <Select
                aria-label={t("workspaceHistory.project")}
                value={project}
                onChange={handleProjectChange}
                size="md"
                options={[
                  { value: "all", label: t("studio.allProjects") },
                  { value: "unassigned", label: t("studio.unassigned") },
                  ...(projects.data?.models ?? []).map((item) => ({
                    value: item.id,
                    label: formatResourceLabel(item.name, item.id),
                  })),
                ]}
              />
            </div>
          </div>
        }
      />

      <PageTabs
        bordered
        tabs={[
          {
            label: t("workspaceHistory.tabs.workspaces"),
            icon: FolderCode,
            isActive: tab === "workspaces",
            onClick: () => setParams({ tab: "workspaces" }),
          },
          {
            label: t("workspaceHistory.tabs.jobs"),
            icon: ListChecks,
            isActive: tab === "jobs",
            onClick: () => setParams({ tab: "jobs" }),
          },
        ]}
      />

      {tab === "workspaces" && (
        <>
          <FilterBar
            hasActiveFilters={
              workspaceStatus !== "all" || workspaceSearch.trim() !== ""
            }
            onReset={() => {
              setWorkspaceStatus("all");
              setWorkspaceSearch("");
            }}
            actions={
              <Button
                className="shrink-0"
                size="md"
                icon={<Plus className="h-4 w-4" />}
                loading={create.isPending}
                disabled={create.isPending}
                onClick={() => create.mutate()}
              >
                {t("workspaceHistory.newWorkspace")}
              </Button>
            }
          >
            <div className="w-full sm:w-64">
              <Input
                size="md"
                aria-label={t("workspaceHistory.searchPlaceholder")}
                placeholder={t("workspaceHistory.searchPlaceholder")}
                value={workspaceSearch}
                onChange={(event) => setWorkspaceSearch(event.target.value)}
              />
            </div>
            <div className="w-full sm:w-60">
              <Select
                aria-label={t("workspaceHistory.workspaceStatus")}
                value={workspaceStatus}
                size="md"
                onChange={setWorkspaceStatus}
                options={[
                  "all",
                  "ready",
                  "preparing",
                  "running",
                  "deleting",
                  "delete_failed",
                ].map((value) => ({
                  value,
                  label: t("workspaceHistory.states." + value),
                }))}
              />
            </div>
          </FilterBar>

          {workspacesQuery.isError ? (
            <Placeholder
              variant="error"
              description={getApiErrorMessage(
                workspacesQuery.error,
                t("studio.failed"),
              )}
              action={
                <Button
                  variant="secondary"
                  onClick={() => void workspacesQuery.refetch()}
                >
                  {t("studio.reload")}
                </Button>
              }
            />
          ) : (
            <Table
              data={filteredWorkspaces}
              columns={workspaceColumns}
              getRowId={(row) => row.id}
              loading={workspacesQuery.isLoading}
              emptyMessage={t("workspaceHistory.noWorkspaces")}
            />
          )}
        </>
      )}

      {tab === "jobs" && (
        <>
          <FilterBar
            hasActiveFilters={
              jobStatus !== "all" ||
              computeFilter !== "all" ||
              jobSearch.trim() !== ""
            }
            onReset={() => {
              setJobStatus("all");
              setComputeFilter("all");
              setJobSearch("");
            }}
            actions={
              <Button
                className="shrink-0"
                size="md"
                icon={<Plus className="h-4 w-4" />}
                loading={create.isPending}
                disabled={create.isPending}
                onClick={() => create.mutate()}
              >
                {t("workspaceHistory.newWorkspace")}
              </Button>
            }
          >
            <div className="w-full sm:w-64">
              <Input
                size="md"
                aria-label={t("workspaceHistory.searchPlaceholder")}
                placeholder={t("workspaceHistory.searchPlaceholder")}
                value={jobSearch}
                onChange={(event) => setJobSearch(event.target.value)}
              />
            </div>
            <div className="w-full sm:w-52">
              <Select
                aria-label={t("workspaceHistory.status")}
                value={jobStatus}
                size="md"
                onChange={setJobStatus}
                options={[
                  { value: "all", label: t("workspaceHistory.allJobStatuses") },
                  { value: "pending", label: tCommon("statuses.pending") },
                  { value: "queued", label: tCommon("statuses.queued") },
                  { value: "running", label: tCommon("statuses.running") },
                  { value: "completed", label: tCommon("statuses.completed") },
                  { value: "failed", label: tCommon("statuses.failed") },
                  { value: "cancelled", label: tCommon("statuses.cancelled") },
                ]}
              />
            </div>
            <div className="w-full sm:w-44">
              <Select
                aria-label={t("workspaceHistory.compute")}
                value={computeFilter}
                size="md"
                onChange={(val) =>
                  setComputeFilter(val as "all" | "cpu" | "gpu")
                }
                options={[
                  { value: "all", label: t("workspaceHistory.allCompute") },
                  { value: "cpu", label: t("workspaceHistory.computeCpu") },
                  { value: "gpu", label: t("studio.gpu") },
                ]}
              />
            </div>
          </FilterBar>

          {jobsQuery.isError ? (
            <Placeholder
              variant="error"
              description={getApiErrorMessage(
                jobsQuery.error,
                t("studio.failed"),
              )}
              action={
                <Button
                  variant="secondary"
                  onClick={() => void jobsQuery.refetch()}
                >
                  {t("studio.reload")}
                </Button>
              }
            />
          ) : (
            <Table
              data={filteredJobs}
              columns={jobColumns}
              getRowId={(row) => row.id}
              loading={jobsQuery.isLoading}
              emptyMessage={t("workspaceHistory.empty")}
            />
          )}
        </>
      )}

      <ConfirmDialog
        open={Boolean(deleting)}
        title={t("workspaceHistory.deleteWorkspace")}
        description={t("workspaceHistory.deleteWorkspaceDescription")}
        confirmText={t("workspaceHistory.deleteWorkspace")}
        tone="danger"
        loading={busy}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          setBusy(true);
          try {
            await remove(deleting.id);
            setDeleting(null);
            clear(deleting.id);
            await refresh();
          } catch (error) {
            toast.error(getApiErrorMessage(error, t("studio.failed")));
          } finally {
            setBusy(false);
          }
        }}
      />
    </PageStack>
  );
}

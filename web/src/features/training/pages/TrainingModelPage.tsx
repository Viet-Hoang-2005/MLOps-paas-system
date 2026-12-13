import { projectListOptions } from "@/features/projects/queryOptions";
import { trainingQueryKeys } from "@/features/training/queryKeys";
import { useCallback, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Eye, Play, Plus, Trash2 } from "lucide-react";
import { Button } from "@/shared/components/Button";
import { Badge } from "@/shared/components/Badge";
import { PageHeader } from "@/shared/components/PageHeader";
import { Placeholder } from "@/shared/components/Placeholder";
import { Table } from "@/shared/components/Table";
import { Select } from "@/shared/components/Select";
import { ConfirmDialog } from "@/shared/components/ConfirmDialog";
import { formatDateTime } from "@/shared/i18n/formatters";
import { getApiErrorMessage } from "@/shared/api/errors";
import { toast } from "@/shared/lib/toastStore";
import {
  listTrainingWorkspaces,
  deleteTrainingWorkspace,
  createTrainingWorkspace,
  type TrainingWorkspace,
} from "@/features/training/api/jobWorkspaceApi";

const getWorkspaceStatusTone = (
  status: TrainingWorkspace["status"],
): "success" | "primary" | "info" | "warning" | "danger" | "neutral" => {
  switch (status) {
    case "ready":
      return "success";
    case "running":
      return "primary";
    case "preparing":
      return "info";
    case "deleting":
      return "warning";
    case "delete_failed":
      return "danger";
    default:
      return "neutral";
  }
};

export default function TrainingModelPage() {
  const { t, i18n } = useTranslation("training");
  const navigate = useNavigate();
  const client = useQueryClient();
  const [project, setProject] = useState("all");
  const [status, setStatus] = useState("all");
  const [deleting, setDeleting] = useState<TrainingWorkspace | null>(null);
  const [busy, setBusy] = useState(false);
  const create = useMutation({
    mutationFn: () => createTrainingWorkspace(),
    retry: false,
    onSuccess: (workspace) => {
      void client.invalidateQueries({ queryKey: trainingQueryKeys.workspaces() });
      navigate(`/dashboard/training/workspaces/${workspace.id}`);
    },
    onError: (error) => {
      toast.error(getApiErrorMessage(error, t("studio.failed")));
    },
  });
  const projects = useQuery(projectListOptions());
  const query = useQuery({
    queryKey: trainingQueryKeys.workspaceList(project),
    queryFn: () =>
      listTrainingWorkspaces(project === "all" ? undefined : project),
    refetchInterval: 4000,
  });
  const open = useCallback(
    (id: string, run = false) =>
      navigate(
        "/dashboard/training/workspaces/" + id + (run ? "?focus=terminal" : ""),
      ),
    [navigate],
  );
  const columns = useMemo<ColumnDef<TrainingWorkspace>[]>(
    () => [
      {
        accessorKey: "id",
        header: t("workspaceHistory.workspaceId"),
        cell: ({ row }) => (
          <Button
            variant="link"
            size="inline"
            onClick={() => open(row.original.id)}
          >
            {row.original.id}
          </Button>
        ),
      },
      { accessorKey: "job_count", header: t("workspaceHistory.title") },
      {
        accessorKey: "status",
        header: t("workspaceHistory.workspaceStatus"),
        cell: ({ row }) => (
          <Badge variant={getWorkspaceStatusTone(row.original.status)}>
            {t("workspaceHistory.states." + row.original.status)}
          </Badge>
        ),
      },
      {
        accessorKey: "created_at",
        header: t("fields.createdAt", { ns: "common" }),
        cell: ({ row }) =>
          formatDateTime(row.original.created_at, i18n.language),
      },
      {
        accessorKey: "updated_at",
        header: t("workspaceHistory.updatedAt"),
        cell: ({ row }) =>
          formatDateTime(row.original.updated_at, i18n.language),
      },
      {
        id: "actions",
        header: t("fields.actions", { ns: "common" }),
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
                  row.original.status === "deleting" || row.original.job_count > 0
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
    [t, i18n.language, open],
  );
  return (
    <section className="space-y-5">
      <PageHeader
        title={t("title")}
        actions={
          <div className="w-60 shrink-0">
            <Select
              aria-label={t("workspaceHistory.project")}
              value={project}
              onChange={setProject}
              className="h-10"
              options={[
                { value: "all", label: t("studio.allProjects") },
                { value: "unassigned", label: t("studio.unassigned") },
                ...(projects.data?.models ?? []).map((item) => ({
                  value: item.id,
                  label: item.name,
                })),
              ]}
            />
          </div>
        }
      />
      <div className="flex items-center justify-between gap-4">
        <div className="w-full sm:w-60">
          <Select
            aria-label={t("workspaceHistory.workspaceStatus")}
            value={status}
            onChange={setStatus}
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
        <Button
          className="shrink-0"
          icon={<Plus className="h-4 w-4" />}
          loading={create.isPending}
          disabled={create.isPending}
          onClick={() => create.mutate()}
        >
          {t("workspaceHistory.newWorkspace")}
        </Button>
      </div>
      {query.isError ? (
        <Placeholder
          variant="error"
          description={getApiErrorMessage(query.error, t("studio.failed"))}
          action={
            <Button variant="secondary" onClick={() => void query.refetch()}>
              {t("studio.reload")}
            </Button>
          }
        />
      ) : (
        <Table
          data={(query.data?.workspaces ?? []).filter(
            (row) => status === "all" || row.status === status,
          )}
          columns={columns}
          getRowId={(row) => row.id}
          loading={query.isLoading}
          emptyMessage={t("workspaceHistory.noWorkspaces")}
        />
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
            await deleteTrainingWorkspace(deleting.id);
            setDeleting(null);
            client.removeQueries({ queryKey: trainingQueryKeys.workspace(deleting.id) });
            await client.invalidateQueries({ queryKey: trainingQueryKeys.workspaces() });
          } catch (error) {
            toast.error(getApiErrorMessage(error, t("studio.failed")));
          } finally {
            setBusy(false);
          }
        }}
      />
    </section>
  );
}

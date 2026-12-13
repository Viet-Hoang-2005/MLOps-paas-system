import { invalidateWorkspaceJobs } from "@/features/training/cache";
import { deploymentQueryKeys } from "@/features/deployments/queryKeys";
import { trainingQueryKeys } from "@/features/training/queryKeys";
import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Eye, Trash2, ArrowLeft } from "lucide-react";
import { BaseDialog } from "@/shared/components/BaseDialog";
import { Table } from "@/shared/components/Table";
import { Button } from "@/shared/components/Button";
import { Badge } from "@/shared/components/Badge";
import { Placeholder } from "@/shared/components/Placeholder";
import { Select } from "@/shared/components/Select";
import { ConfirmDialog } from "@/shared/components/ConfirmDialog";
import { formatDateTime } from "@/shared/i18n/formatters";
import { getApiErrorMessage } from "@/shared/api/errors";
import { toast } from "@/shared/lib/toastStore";
import { listWorkspaceJobs } from "@/features/training/api/jobWorkspaceApi";
import { deleteTrainingJob } from "@/features/training/api/trainingApi";
import { getJobStatusVariant } from "@/features/training/lib/status";
import type { TrainingJob, TrainingJobStatus } from "@/features/training/types";

const JOB_STATUSES: TrainingJobStatus[] = [
  "pending",
  "queued",
  "uploading",
  "running",
  "completed",
  "failed",
  "cancelling",
  "cancelled",
];

export function TrainingJobDialog({
  workspaceId,
  currentJobId,
  onClose,
}: {
  workspaceId: string;
  currentJobId?: string;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation("training");
  const navigate = useNavigate();
  const client = useQueryClient();
  const [statusFilter, setStatusFilter] = useState("all");
  const [deleting, setDeleting] = useState<TrainingJob | null>(null);
  const [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: trainingQueryKeys.workspaceJobs(workspaceId),
    queryFn: () => listWorkspaceJobs(workspaceId),
    refetchInterval: 4000,
  });

  const handleStatusFilterChange = (value: string) => {
    setStatusFilter(value);
  };

  const filteredJobs = useMemo(() => {
    const jobs = query.data?.training_jobs ?? [];
    if (statusFilter === "all") return jobs;
    return jobs.filter((job) => job.status === statusFilter);
  }, [query.data?.training_jobs, statusFilter]);

  const open = useCallback(
    (id?: string) => {
      navigate(
        `/dashboard/training/workspaces/${workspaceId}${id ? `/job/${id}` : ""}`,
      );
      onClose();
    },
    [navigate, workspaceId, onClose],
  );
  const columns = useMemo<ColumnDef<TrainingJob>[]>(
    () => [
      {
        accessorKey: "id",
        header: t("workspaceHistory.jobId"),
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
      {
        accessorKey: "project_name",
        header: t("workspaceHistory.project"),
        cell: ({ row }) => row.original.project_name || t("studio.unassigned"),
      },
      {
        accessorKey: "status",
        header: t("workspaceHistory.status"),
        cell: ({ row }) => (
          <Badge variant={getJobStatusVariant(row.original.status)}>
            {t(`detail.statuses.${row.original.status}`)}
          </Badge>
        ),
      },
      {
        id: "started",
        header: t("workspaceHistory.trainingAt"),
        cell: ({ row }) =>
          row.original.runtime_started_at || row.original.started_at
            ? formatDateTime(
                row.original.runtime_started_at || row.original.started_at!,
                i18n.language,
              )
            : "—",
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
              icon={<Trash2 className="h-4 w-4" />}
              className="text-color-danger hover:text-color-danger-hover"
              disabled={row.original.deletion_pending}
              aria-label={t("workspaceHistory.delete")}
              onClick={() => setDeleting(row.original)}
            />
          </div>
        ),
      },
    ],
    [t, i18n.language, open],
  );
  return (
    <BaseDialog
      title={t("workspaceHistory.title")}
      onClose={onClose}
      className="w-[min(96vw,80rem)]"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Button
            variant="primary"
            disabled={!currentJobId}
            icon={<ArrowLeft className="h-4 w-4" />}
            onClick={() => open()}
          >
            {t("workspaceHistory.currentWorkspace")}
          </Button>
          <div className="w-full sm:w-60">
            <Select
              aria-label={t("workspaceHistory.status")}
              value={statusFilter}
              onChange={handleStatusFilterChange}
              options={[
                { value: "all", label: t("statusFilter.all") },
                ...JOB_STATUSES.map((status) => ({
                  value: status,
                  label: t(`detail.statuses.${status}`),
                })),
              ]}
            />
          </div>
        </div>
        {query.isError ? (
          <Placeholder
            variant="error"
            compact
            description={getApiErrorMessage(query.error, t("studio.failed"))}
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void query.refetch()}
              >
                {t("studio.reload")}
              </Button>
            }
          />
        ) : (
          <Table
            data={filteredJobs}
            columns={columns}
            getRowId={(row) => row.id}
            loading={query.isLoading}
            emptyMessage={t("workspaceHistory.empty")}
            pageSize={10}
          />
        )}
      </div>
      <ConfirmDialog
        open={Boolean(deleting)}
        title={t("workspaceHistory.delete")}
        description={t("workspaceHistory.deleteJobDescription")}
        tone="danger"
        loading={busy}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          setBusy(true);
          try {
            await deleteTrainingJob(deleting.id);
            if (deleting.id === currentJobId) open();
            client.removeQueries({ queryKey: trainingQueryKeys.job(deleting.id) });
            client.removeQueries({ queryKey: trainingQueryKeys.workspaceJob(workspaceId, deleting.id) });
            await Promise.all([
              invalidateWorkspaceJobs(client, workspaceId),
              client.invalidateQueries({ queryKey: trainingQueryKeys.workspace(workspaceId), exact: true }),
              client.invalidateQueries({ queryKey: deploymentQueryKeys.jobs() }),
            ]);
            setDeleting(null);
          } catch (error) {
            toast.error(getApiErrorMessage(error, t("studio.failed")));
          } finally {
            setBusy(false);
          }
        }}
      />
    </BaseDialog>
  );
}

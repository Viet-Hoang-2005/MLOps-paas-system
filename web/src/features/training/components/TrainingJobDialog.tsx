import {
  useTrainingJobs,
  useTrainingJobDeletion,
} from "@/features/training/hooks/useTrainingJobs";
import { useRenameTrainingJob } from "@/features/training/hooks/useRenameTraining";
import { routes } from "@/app/router/paths";

import { useCallback, useMemo, useState } from "react";

import type { ColumnDef } from "@tanstack/react-table";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Eye, Trash2, ArrowLeft } from "lucide-react";
import { BaseDialog } from "@/shared/components/dialogs/BaseDialog";
import { EditableResourceName } from "@/shared/components/data-display/EditableResourceName";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { Table } from "@/shared/components/data-display/Table";
import { Button } from "@/shared/components/ui/Button";
import { Badge } from "@/shared/components/ui/Badge";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Select } from "@/shared/components/ui/Select";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { formatDateTime } from "@/shared/i18n/formatters";
import { getApiErrorMessage } from "@/shared/api/errors";
import { shortenResourceId } from "@/shared/lib/resourceName";
import { toast } from "@/shared/lib/toastStore";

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
  const { remove, refresh, clear } = useTrainingJobDeletion(workspaceId);
  const renameJob = useRenameTrainingJob();
  const [statusFilter, setStatusFilter] = useState("all");
  const [deleting, setDeleting] = useState<TrainingJob | null>(null);
  const [busy, setBusy] = useState(false);
  const query = useTrainingJobs(workspaceId);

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
              to={routes.trainingJob(workspaceId, job.id)}
              onNavigate={onClose}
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
    [t, i18n.language, onClose, open, renameJob, workspaceId],
  );
  return (
    <BaseDialog
      title={t("workspaceHistory.title")}
      onClose={onClose}
      className="w-[min(96vw,80rem)]"
    >
      <div className="flex flex-col gap-section">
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
            await remove(deleting.id);
            if (deleting.id === currentJobId) open();
            clear(deleting.id);
            await refresh();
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

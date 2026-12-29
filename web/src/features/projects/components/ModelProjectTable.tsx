import { routes } from "@/app/router/paths";
import { useProjectActions } from "@/features/projects/hooks/useProjectActions";

import { EditMetadataDialog } from "@/features/projects/components/EditMetadataDialog";
import type { ModelProject } from "@/features/projects/types";

import { getApiErrorMessage } from "@/shared/api/errors";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Callout } from "@/shared/components/feedback/Callout";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { EditableResourceName } from "@/shared/components/data-display/EditableResourceName";
import { ModelStatusBadge } from "@/shared/components/ui/ModelStatusBadge";
import { Table } from "@/shared/components/data-display/Table";
import { formatDateTime } from "@/shared/i18n/formatters";
import { toast } from "@/shared/lib/toastStore";

import type { ColumnDef } from "@tanstack/react-table";
import { PenLine, Settings2, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

export interface ModelProjectTableProps {
  data: ModelProject[];
  loading?: boolean;
  emptyMessage?: string;
}

export function ModelProjectTable({
  data,
  loading = false,
  emptyMessage,
}: ModelProjectTableProps) {
  const { t, i18n } = useTranslation("projects");
  const navigate = useNavigate();
  const [editingProject, setEditingProject] = useState<ModelProject | null>(
    null,
  );
  const [deletingProject, setDeletingProject] = useState<ModelProject | null>(
    null,
  );

  const { update, patch, remove } = useProjectActions({
    onUpdated: () => setEditingProject(null),
    onDeletionRequested: () => setDeletingProject(null),
  });

  const { mutateAsync: patchProjectAsync, isPending: patchPending } = patch;

  const columns = useMemo<ColumnDef<ModelProject>[]>(
    () => [
      {
        accessorKey: "name",
        header: t("workflow.name"),
        cell: ({ row }) => {
          const project = row.original;
          return (
            <EditableResourceName
              mode="popover"
              name={project.name}
              isDefaultName
              editable={project.deletion_state !== "deleting"}
              isPending={patchPending}
              to={routes.projectOverview(project.id)}
              onSave={async (nextName) => {
                if (!nextName) return;
                await patchProjectAsync({
                  id: project.id,
                  payload: { name: nextName },
                });
                toast.success(t("messages.updateSuccess"));
              }}
            />
          );
        },
      },
      {
        accessorKey: "description",
        header: t("fields.description", { ns: "common" }),
        cell: ({ row }) => (
          <p
            className="max-w-70 md:max-w-sm lg:max-w-md whitespace-pre-line wrap-break-word text-color-muted-foreground"
            title={row.original.description || undefined}
          >
            {row.original.description || "—"}
          </p>
        ),
      },
      {
        accessorKey: "flavor",
        header: t("flavor"),
        cell: ({ row }) => (
          <span className="whitespace-nowrap">
            {row.original.flavor || "—"}
          </span>
        ),
      },
      {
        accessorKey: "access_mode",
        header: t("fields.accessMode", { ns: "common" }),
        cell: ({ row }) => (
          <Badge variant="neutral">
            {row.original.access_mode === "public"
              ? t("fields.public", { ns: "common" })
              : t("fields.private", { ns: "common" })}
          </Badge>
        ),
      },
      {
        accessorKey: "lifecycle_status",
        header: t("workflow.modelStatus"),
        cell: ({ row }) => (
          <ModelStatusBadge
            deletionState={row.original.deletion_state}
            lifecycleStatus={row.original.lifecycle_status}
          />
        ),
      },
      {
        id: "version",
        header: t("workflow.runningVersion"),
        accessorFn: (row) =>
          row.running_version_number ??
          (row.lifecycle_status === "running"
            ? row.active_endpoint?.version_number
            : null) ??
          "",
        cell: ({ row }) => {
          const rawVersion =
            row.original.running_version_number ??
            (row.original.lifecycle_status === "running"
              ? row.original.active_endpoint?.version_number
              : null);
          const displayVersion = rawVersion
            ? rawVersion.startsWith("v")
              ? rawVersion
              : `v${rawVersion}`
            : "—";
          return (
            <span className="font-mono whitespace-nowrap">
              {displayVersion}
            </span>
          );
        },
      },
      {
        accessorKey: "updated_at",
        header: t("updated"),
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-color-muted-foreground">
            {formatDateTime(row.original.updated_at, i18n.language)}
          </span>
        ),
      },
      {
        id: "actions",
        header: t("fields.actions", { ns: "common" }),
        cell: ({ row }) => (
          <div className="flex items-center gap-1 whitespace-nowrap">
            <Button
              size="icon"
              variant="ghost"
              icon={<PenLine className="h-4 w-4" />}
              onClick={() => setEditingProject(row.original)}
              aria-label={t("workflow.editProjectInfo")}
              title={t("workflow.editProjectInfo")}
            />
            <Button
              size="icon"
              variant="ghost"
              icon={<Settings2 className="h-4 w-4" />}
              onClick={() =>
                navigate(`/dashboard/projects/${row.original.id}/edit`, {
                  state: { from: "projects" },
                })
              }
              aria-label={t("workflow.editProjectPreview")}
              title={t("workflow.editProjectPreview")}
            />
            <Button
              size="icon"
              variant="ghost"
              icon={<Trash2 className="h-4 w-4" />}
              className="text-color-danger hover:text-color-danger-hover"
              onClick={() => setDeletingProject(row.original)}
              aria-label={t("workflow.delete")}
              title={t("workflow.delete")}
            />
          </div>
        ),
      },
    ],
    [t, i18n.language, navigate, patchPending, patchProjectAsync],
  );

  return (
    <>
      <Table
        columns={columns}
        data={data}
        getRowId={(row) => row.id}
        loading={loading}
        emptyMessage={emptyMessage}
      />
      {editingProject && (
        <EditMetadataDialog
          open={Boolean(editingProject)}
          onClose={() => setEditingProject(null)}
          project={{
            name: editingProject.name,
            description: editingProject.description,
            access_mode: editingProject.access_mode,
          }}
          onSave={(payload) =>
            update.mutateAsync({ id: editingProject.id, payload })
          }
          loading={update.isPending}
          error={update.error}
        />
      )}
      <ConfirmDialog
        open={Boolean(deletingProject)}
        title={t("workflow.delete")}
        description={t("workflow.deleteHint")}
        tone="danger"
        loading={remove.isPending}
        onConfirm={() => {
          if (deletingProject) {
            remove.mutate(deletingProject.id);
          }
        }}
        onCancel={() => setDeletingProject(null)}
      />
      {remove.isError && (
        <Callout
          variant="danger"
          description={getApiErrorMessage(remove.error, t("workflow.failed"))}
        />
      )}
    </>
  );
}

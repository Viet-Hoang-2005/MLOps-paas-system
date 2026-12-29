import { useDeployments } from "@/features/deployments/hooks/useDeploymentQueries";
import { runDeploymentPath } from "@/features/deployments/navigation";
import type { Deployment } from "@/features/deployments/types";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { Table } from "@/shared/components/data-display/Table";
import { Stack } from "@/shared/components/layout/Stack";
import { Title } from "@/shared/components/layout/Title";
import { Button } from "@/shared/components/ui/Button";
import { StatusBadge } from "@/shared/components/ui/StatusBadge";
import { formatDateTime } from "@/shared/i18n/formatters";
import { defaultDisplayName } from "@/shared/lib/resourceName";
import type { ColumnDef } from "@tanstack/react-table";
import { ExternalLink } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

export function DeploymentsVersionPage({
  projectId,
  versionId,
}: {
  projectId: string;
  versionId: string;
}) {
  const { t, i18n } = useTranslation("versions");
  const { t: tCommon } = useTranslation("common");
  const deployments = useDeployments();

  const versionDeployments = useMemo(
    () =>
      (deployments.data ?? []).filter((item) => item.version_id === versionId),
    [deployments.data, versionId],
  );

  const columns: ColumnDef<Deployment>[] = [
    {
      accessorKey: "display_name",
      header: tCommon("fields.name"),
      cell: ({ row }) => {
        const name =
          row.original.display_name ||
          defaultDisplayName("deploy", row.original.id);
        return (
          <Link
            to={runDeploymentPath(
              projectId,
              row.original.build_id,
              row.original.id,
            )}
            className="text-style-body-strong text-color-primary hover:underline"
          >
            {name}
          </Link>
        );
      },
    },
    {
      accessorKey: "id",
      header: t("workspace.deploymentId"),
      cell: ({ row }) => <ResourceId value={row.original.id} maxLength={8} />,
    },
    {
      accessorKey: "build_id",
      header: t("workspace.buildId"),
      cell: ({ row }) => (
        <div className="flex flex-wrap items-center gap-1.5">
          {row.original.build_display_name && (
            <span className="max-w-36 truncate text-style-body text-color-foreground">
              {row.original.build_display_name}
            </span>
          )}
          <ResourceId value={row.original.build_id} maxLength={8} />
        </div>
      ),
    },
    {
      accessorKey: "status",
      header: tCommon("fields.status"),
      cell: ({ row }) => <StatusBadge status={row.original.status} />,
    },
    {
      accessorKey: "deployed_at",
      header: t("workspace.deployedAt"),
      cell: ({ row }) => (
        <span className="text-color-muted-foreground">
          {row.original.deployed_at
            ? formatDateTime(row.original.deployed_at, i18n.language)
            : "—"}
        </span>
      ),
    },
    {
      accessorKey: "stopped_at",
      header: t("workspace.stoppedAt"),
      cell: ({ row }) => (
        <span className="text-color-muted-foreground">
          {row.original.stopped_at
            ? formatDateTime(row.original.stopped_at, i18n.language)
            : "—"}
        </span>
      ),
    },
    {
      id: "actions",
      header: tCommon("fields.actions"),
      enableSorting: false,
      cell: ({ row }) => (
        <Button
          asChild
          size="sm"
          variant="secondary"
          icon={<ExternalLink className="h-3.5 w-3.5" />}
        >
          <Link
            to={runDeploymentPath(
              projectId,
              row.original.build_id,
              row.original.id,
            )}
          >
            {t("workspace.viewDeployment")}
          </Link>
        </Button>
      ),
    },
  ];

  return (
    <Stack as="section" gap="group">
      <Title
        title={t("workspace.deploymentsTitle")}
        description={t("workspace.deploymentsDesc")}
      />
      <Table
        columns={columns}
        data={versionDeployments}
        getRowId={(row) => row.id}
        loading={deployments.isLoading}
        emptyMessage={t("workspace.noDeployments")}
      />
    </Stack>
  );
}

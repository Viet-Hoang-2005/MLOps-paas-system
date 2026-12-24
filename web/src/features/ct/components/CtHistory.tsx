import { useState } from "react";
import { Link } from "react-router-dom";
import type { ColumnDef } from "@tanstack/react-table";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import {
  useReplaySessions,
  useRevisions,
} from "@/features/ct/hooks/useCtWorkspaceQueries";
import type { ReplaySession } from "@/features/ct/api/replayApi";
import type { ConfigRevision } from "@/features/ct/workspaceTypes";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { Table } from "@/shared/components/data-display/Table";
import { Title } from "@/shared/components/layout/Title";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { SegmentedControl } from "@/shared/components/ui/SegmentedControl";
import { StatusBadge } from "@/shared/components/ui/StatusBadge";
import { CtContent, type CtListRoute } from "./CtContent";
import { MaintenanceRuns } from "./MaintenanceRuns";

export function CtHistory({
  projectId,
  canViewRevisions,
  canViewReplays,
  runsRoute,
}: {
  projectId: string;
  canViewRevisions: boolean;
  canViewReplays: boolean;
  runsRoute: CtListRoute;
}) {
  const { t, date, number } = useCtFormatters();
  const [section, setSection] = useState<"runs" | "replays" | "revisions">(
    "runs",
  );

  const replaysQuery = useReplaySessions(
    projectId,
    section === "replays" && canViewReplays,
  );
  const revisionsQuery = useRevisions(
    projectId,
    section === "revisions" && canViewRevisions,
  );

  const replayColumns: ColumnDef<ReplaySession>[] = [
    {
      accessorKey: "id",
      header: t("history.sessionId"),
      cell: ({ row }) => <ResourceId value={row.original.id} />,
    },
    {
      accessorKey: "mode",
      header: t("history.mode"),
      cell: ({ row }) => (
        <Badge variant="neutral">
          {t(`self.replayConsole.${row.original.mode}`, {
            defaultValue: row.original.mode,
          })}
        </Badge>
      ),
    },
    {
      accessorKey: "state",
      header: t("fields.status"),
      cell: ({ row }) => <StatusBadge status={row.original.state} />,
    },
    {
      id: "progress",
      header: t("history.windowsProgress"),
      cell: ({ row }) => (
        <span className="font-mono">
          {number(row.original.cursor)} / {number(row.original.total_windows)}
        </span>
      ),
    },
    {
      id: "actions",
      header: t("fields.actions", { ns: "common" }),
      enableSorting: false,
      cell: ({ row }) => (
        <Button asChild size="sm" variant="secondary">
          <Link to={`?tab=replay&session=${encodeURIComponent(row.original.id)}`}>
            {t("history.openSession")}
          </Link>
        </Button>
      ),
    },
  ];

  const revisionColumns: ColumnDef<ConfigRevision>[] = [
    {
      accessorKey: "version",
      header: t("history.revisionVersion"),
      cell: ({ row }) => (
        <span className="font-mono font-semibold">
          {`v${number(row.original.version)}`}
        </span>
      ),
    },
    {
      id: "title",
      header: t("history.revisionTitle"),
      cell: ({ row }) => row.original.document.title || "—",
    },
    {
      accessorKey: "state",
      header: t("fields.status"),
      cell: ({ row }) => <StatusBadge status={row.original.state} />,
    },
    {
      accessorKey: "baseline",
      header: t("history.baseline"),
      cell: ({ row }) => <StatusBadge status={row.original.baseline} />,
    },
    {
      accessorKey: "created_at",
      header: t("fields.createdAt", { ns: "common" }),
      cell: ({ row }) => date(row.original.created_at),
    },
  ];

  const options = [
    { value: "runs" as const, label: t("tabs.runs") },
    ...(canViewReplays
      ? [{ value: "replays" as const, label: t("history.replaySessions") }]
      : []),
    ...(canViewRevisions
      ? [{ value: "revisions" as const, label: t("history.policyRevisions") }]
      : []),
  ];

  return (
    <div className="flex flex-col gap-section">
      <Title
        title={t("history.title")}
        description={t("history.description")}
      />
      <SegmentedControl
        value={section}
        onChange={setSection}
        options={options}
        className="self-start"
      />

      {section === "runs" && (
        <MaintenanceRuns projectId={projectId} {...runsRoute} />
      )}

      {section === "replays" && canViewReplays && (
        <CtContent query={replaysQuery}>
          {(rows) => (
            <Table
              columns={replayColumns}
              data={rows}
              getRowId={(row) => row.id}
              emptyMessage={t("history.noReplays")}
            />
          )}
        </CtContent>
      )}

      {section === "revisions" && canViewRevisions && (
        <CtContent query={revisionsQuery}>
          {(rows) => (
            <Table
              columns={revisionColumns}
              data={rows}
              getRowId={(row) => row.id}
              emptyMessage={t("history.noRevisions")}
            />
          )}
        </CtContent>
      )}
    </div>
  );
}

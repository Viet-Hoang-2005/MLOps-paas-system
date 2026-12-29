import { useTrainingJob } from "@/features/training/hooks/useTrainingJob";

import type { Build } from "@/features/deployments/types";
import type { ModelVersion } from "@/features/versions/types";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { Badge } from "@/shared/components/ui/Badge";
import { CardSummary } from "@/shared/components/ui/Card";
import { Table } from "@/shared/components/data-display/Table";
import { TextArea } from "@/shared/components/ui/TextArea";
import { MetricGrid } from "@/shared/components/layout/MetricGrid";
import { Stack } from "@/shared/components/layout/Stack";
import { Title } from "@/shared/components/layout/Title";
import { formatBytes, formatDateTime } from "@/shared/i18n/formatters";
import { formatResourceLabel } from "@/shared/lib/resourceName";
import { Button } from "@/shared/components/ui/Button";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Activity,
  Calendar,
  Container,
  GitCommit,
  Hash,
  Layers,
  Lock,
} from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

export interface InformationVersionPageProps {
  version: ModelVersion;
  build?: Build;
  runningId?: string;
}

type ArtifactItem = ModelVersion["artifacts"][number];

export function InformationVersionPage({
  version,
  build,
  runningId,
}: InformationVersionPageProps) {
  const { t, i18n } = useTranslation("versions");

  const sourceJob = useTrainingJob(version.source_job_id);
  const isRunning = version.id === runningId;

  let statusText = t("workspace.registered");
  let statusColor = "text-color-info";
  let statusTone: "default" | "success" | "warning" | "error" | "info" = "info";

  if (isRunning) {
    statusText = t("workspace.running");
    statusColor = "text-color-success";
    statusTone = "success";
  } else if (version.deployability === "invalid") {
    statusText = t("workspace.invalid");
    statusColor = "text-color-danger";
    statusTone = "error";
  } else if (version.deployability === "track_only") {
    statusText = t("workspace.track_only");
    statusColor = "text-color-warning";
    statusTone = "warning";
  }

  const imageUri =
    build?.image_uri ||
    version.artifacts.find((a) => a.kind === "model")?.name ||
    "—";

  const resolvedBuildId = build?.id || version.build_id || "";
  const buildDisplayName =
    build?.display_name || version.build_display_name || "";
  const sourceJobDisplayName =
    version.source_job_display_name || sourceJob.data?.display_name || "";

  const artifactColumns = useMemo<ColumnDef<ArtifactItem>[]>(
    () => [
      {
        accessorKey: "name",
        header: t("fields.name", { ns: "common" }),
        cell: ({ row }) => (
          <span className="font-mono font-medium text-color-foreground">
            {row.original.name}
          </span>
        ),
      },
      {
        accessorKey: "kind",
        header: t("workspace.kind"),
        cell: ({ row }) => (
          <span className="text-color-muted-foreground">
            {row.original.kind}
          </span>
        ),
      },
      {
        accessorKey: "size_bytes",
        header: t("workspace.size"),
        cell: ({ row }) => (
          <span className="text-color-muted-foreground">
            {formatBytes(row.original.size_bytes)}
          </span>
        ),
      },
      {
        accessorKey: "checksum",
        header: t("workspace.checksum"),
        cell: ({ row }) => (
          <span
            className="block truncate text-style-caption-strong text-color-muted-foreground"
            title={row.original.checksum || undefined}
          >
            {row.original.checksum || "—"}
          </span>
        ),
      },
      {
        id: "status",
        header: () => (
          <div className="text-right">
            {t("fields.status", { ns: "common" })}
          </div>
        ),
        cell: () => (
          <div className="flex justify-end">
            <Badge variant="neutral" className="inline-flex items-center gap-1">
              <Lock className="h-3 w-3" />
              {t("workspace.immutableBadge")}
            </Badge>
          </div>
        ),
      },
    ],
    [t],
  );

  return (
    <div className="flex flex-col gap-relaxed">
      {/* 4 CardSummary */}
      <MetricGrid>
        <CardSummary
          label={t("workspace.modelStatus")}
          value={<span className={statusColor}>{statusText}</span>}
          icon={<Activity className="h-5 w-5" />}
          tone={statusTone}
        />

        <CardSummary
          label={t("workspace.modelVersion")}
          value={`v${version.version}`}
          icon={<GitCommit className="h-5 w-5" />}
        />

        <CardSummary
          label={t("workspace.flavor")}
          value={
            <span className="font-semibold text-color-foreground">
              {version.flavor || "—"}
            </span>
          }
          icon={<Layers className="h-5 w-5" />}
        />

        <CardSummary
          label={t("workspace.registeredAt")}
          value={
            <span className="text-style-body font-medium">
              {formatDateTime(version.registered_at, i18n.language)}
            </span>
          }
          icon={<Calendar className="h-5 w-5" />}
        />
      </MetricGrid>

      {/* Build & Register Details */}
      <Stack as="section" gap="group">
        <Title
          title={t("workspace.buildAndRegisterTitle")}
          description={t("workspace.buildAndRegisterDesc")}
          action={
            sourceJob.data ? (
              <Button asChild variant="secondary" size="md">
                <Link
                  to={`/dashboard/training/workspaces/${sourceJob.data.workspace_id}/job/${sourceJob.data.id}`}
                >
                  {sourceJobDisplayName
                    ? `${t("workspace.trainingJob")}: ${formatResourceLabel(sourceJobDisplayName, sourceJob.data.id)}`
                    : t("workspace.trainingJob")}
                </Link>
              </Button>
            ) : null
          }
        />
        <div className="grid grid-cols-1 gap-group sm:grid-cols-2">
          <CardSummary
            label={t("workspace.image")}
            value={
              <span
                className="block truncate font-mono text-style-body text-color-foreground"
                title={imageUri}
              >
                {imageUri}
              </span>
            }
            icon={<Container className="h-5 w-5" />}
          />
          <CardSummary
            label={t("workspace.buildId")}
            value={
              resolvedBuildId ? (
                <div className="flex flex-wrap items-center gap-2">
                  {buildDisplayName && (
                    <span
                      className="truncate text-style-body-strong text-color-foreground"
                      title={buildDisplayName}
                    >
                      {buildDisplayName}
                    </span>
                  )}
                  <ResourceId value={resolvedBuildId} maxLength={8} />
                </div>
              ) : (
                "—"
              )
            }
            className="text-style-body-strong text-color-foreground"
            icon={<Hash className="h-5 w-5" />}
          />
        </div>
      </Stack>

      {/* Artifacts Table */}
      <Stack as="section" gap="group">
        <Title
          title={t("workspace.artifacts")}
          description={t("workspace.artifactsDesc")}
        />
        <Table
          data={version.artifacts}
          columns={artifactColumns}
          getRowId={(row) => row.id || row.name}
          emptyMessage={t("workspace.noArtifacts")}
        />
      </Stack>

      {/* Requirements */}
      <Stack as="section" gap="group">
        <Title
          title={t("workspace.requirements")}
          description={t("workspace.requirementsDesc")}
        />
        <TextArea
          id="version-requirements"
          readOnly
          value={version.requirements_snapshot || ""}
          placeholder={t("workspace.noRequirements")}
          minHeight="min-h-48"
        />
      </Stack>
    </div>
  );
}

export { InformationVersionPage as VersionInformationTab };

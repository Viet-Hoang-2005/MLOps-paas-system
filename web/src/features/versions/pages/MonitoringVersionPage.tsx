import { routes } from "@/app/router/paths";
import { summarizeDriftRuns } from "@/features/monitoring/driftMetrics";
import {
  useDriftMonitoringJobs,
  useDriftMonitor,
  type DriftMonitoringResult,
} from "@/features/monitoring/hooks/useDriftMonitoring";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { CardSummary } from "@/shared/components/ui/Card";
import { Select } from "@/shared/components/ui/Select";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { Table } from "@/shared/components/data-display/Table";
import { MetricGrid } from "@/shared/components/layout/MetricGrid";
import { Stack } from "@/shared/components/layout/Stack";
import { Title } from "@/shared/components/layout/Title";
import { formatDateTime, formatNumber } from "@/shared/i18n/formatters";
import {
  defaultDisplayName,
  formatResourceLabel,
} from "@/shared/lib/resourceName";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Eye,
  LineChart,
  Plus,
  TrendingUp,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

export interface MonitoringVersionPageProps {
  projectId: string;
  versionId: string;
}

export function MonitoringVersionPage({
  projectId,
  versionId,
}: MonitoringVersionPageProps) {
  const { t, i18n } = useTranslation("versions");
  const { t: tCommon } = useTranslation("common");
  const navigate = useNavigate();

  const { data: jobs, isLoading: isLoadingJobs } =
    useDriftMonitoringJobs(projectId);

  const versionJobs = useMemo(
    () => (jobs ?? []).filter((job) => job.version_id === versionId),
    [jobs, versionId],
  );
  const [selectedMonitorId, setSelectedMonitorId] = useState<string>("");
  const activeJob =
    versionJobs.find((job) => job.id === selectedMonitorId) ?? versionJobs[0];

  const { data: monitor, isLoading: isLoadingResults } = useDriftMonitor(
    activeJob?.deletion_requested ? undefined : activeJob?.id,
  );
  const results = monitor?.deletion_requested ? undefined : monitor?.runs;

  const {
    totalRuns,
    driftDetectedRuns,
    healthyRuns,
    driftRate,
  } = summarizeDriftRuns(results);

  const handleViewReport = (runId: string) => {
    navigate(`/dashboard/projects/${projectId}/monitoring/report/${runId}`);
  };

  const columns: ColumnDef<DriftMonitoringResult>[] = [
    {
      accessorKey: "display_name",
      header: tCommon("fields.name"),
      cell: ({ row }) => {
        const name =
          row.original.display_name ||
          defaultDisplayName("drift", row.original.id);
        return (
          <Button
            variant="link"
            size="inline"
            className="font-medium disabled:no-underline"
            disabled={
              row.original.status !== "completed" ||
              !row.original.report_html_uri
            }
            onClick={() => handleViewReport(row.original.id)}
          >
            {name}
          </Button>
        );
      },
    },
    {
      accessorKey: "id",
      header: t("workspace.runId", "Run ID"),
      cell: ({ row }) => <ResourceId value={row.original.id} maxLength={8} />,
    },
    {
      accessorKey: "created_at",
      header: t("workspace.runAt", "Run At"),
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-color-muted-foreground">
          {formatDateTime(row.original.created_at, i18n.language)}
        </span>
      ),
    },
    {
      id: "production_records",
      header: t("workspace.productionRecords", "Production Records"),
      cell: ({ row }) => {
        const count =
          row.original.production_records ??
          (
            row.original.summary as {
              production_records?: number;
              samples?: number;
            }
          )?.production_records ??
          (
            row.original.summary as {
              production_records?: number;
              samples?: number;
            }
          )?.samples;
        return (
          <span className="font-mono">
            {count != null ? formatNumber(count, i18n.language) : "—"}
          </span>
        );
      },
    },
    {
      accessorKey: "drift_score",
      header: t("workspace.driftScore", "Drift Score"),
      cell: ({ row }) => (
        <span className="font-mono font-semibold">
          {row.original.drift_score == null
            ? t("statuses.none", { ns: "common" })
            : `${formatNumber(row.original.drift_score * 100, i18n.language, {
                minimumFractionDigits: 1,
                maximumFractionDigits: 1,
              })}%`}
        </span>
      ),
    },
    {
      id: "status",
      header: t("fields.status", { ns: "common" }),
      cell: ({ row }) => {
        if (row.original.status !== "completed")
          return <Badge variant="neutral">{row.original.status}</Badge>;
        return (
          <Badge variant={row.original.has_drift ? "danger" : "success"}>
            {row.original.has_drift
              ? t("workspace.driftDetected", "Drift Detected")
              : t("workspace.noDrift", "Healthy")}
          </Badge>
        );
      },
    },
    {
      id: "actions",
      header: t("fields.actions", { ns: "common" }),
      enableSorting: false,
      cell: ({ row }) => (
        <Button
          size="sm"
          variant="secondary"
          icon={<Eye className="h-4 w-4" />}
          disabled={
            row.original.status !== "completed" || !row.original.report_html_uri
          }
          onClick={() => handleViewReport(row.original.id)}
        >
          {t("workspace.viewReport", "View Report")}
        </Button>
      ),
    },
  ];

  if (isLoadingJobs) {
    return (
      <Placeholder className="min-h-80">
        <Loading size="lg" text={t("workspace.loading", "Loading...")} />
      </Placeholder>
    );
  }

  if (activeJob?.deletion_requested) {
    return (
      <Placeholder className="min-h-80">
        <Loading size="md" text={tCommon("statuses.deleting")} />
      </Placeholder>
    );
  }

  if (!activeJob) {
    return (
      <Placeholder
        role="tabpanel"
        className="min-h-80"
        icon={<LineChart className="h-6 w-6 text-color-primary" />}
        title={t(
          "workspace.noMonitoringJobTitle",
          "No Drift Monitor Configured",
        )}
        description={t(
          "workspace.noMonitoringJobDesc",
          "There is no drift monitoring job configured for this model version yet.",
        )}
        action={
          <Button
            variant="secondary"
            icon={<Plus className="h-4 w-4" />}
            onClick={() => navigate(routes.newMonitoring(projectId))}
          >
            {t("workspace.createMonitor", "Configure Drift Monitor")}
          </Button>
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-page">
      <Stack as="section" gap="group">
        <Title
          title={t("workspace.evidentlyRuns", "Evidently Drift Runs")}
          description={t(
            "workspace.evidentlyRunsDesc",
            "History of data drift detection executions and quality reports for this model version.",
          )}
          action={
            versionJobs.length > 1 ? (
              <div className="w-full sm:w-64">
                <Select
                  size="md"
                  aria-label={t("workspace.selectMonitor")}
                  value={activeJob.id}
                  onChange={setSelectedMonitorId}
                  options={versionJobs.map((job) => ({
                    value: job.id,
                    label: formatResourceLabel(
                      job.display_name || job.name,
                      job.id,
                    ),
                  }))}
                />
              </div>
            ) : undefined
          }
        />

        {/* 4 CardSummary for Evidently Data Drift Job */}
        <MetricGrid>
          <CardSummary
            label={t("workspace.totalRuns", "Total Runs")}
            value={formatNumber(totalRuns, i18n.language)}
            icon={<Activity className="h-5 w-5" />}
          />
          <CardSummary
            label={t("workspace.driftDetectedCount", "Drift Detected")}
            value={formatNumber(driftDetectedRuns, i18n.language)}
            icon={<AlertTriangle className="h-5 w-5" />}
            tone={driftDetectedRuns > 0 ? "error" : "default"}
          />
          <CardSummary
            label={t("workspace.healthyCount", "Healthy")}
            value={formatNumber(healthyRuns, i18n.language)}
            icon={<CheckCircle2 className="h-5 w-5" />}
            tone={healthyRuns > 0 ? "success" : "default"}
          />
          <CardSummary
            label={t("workspace.driftDetectionRate", "Drift Detection Rate")}
            value={
              driftRate == null
                ? t("workspace.insufficientData")
                : `${formatNumber(driftRate, i18n.language, { maximumFractionDigits: 1 })}%`
            }
            icon={<TrendingUp className="h-5 w-5" />}
            tone={driftRate != null && driftRate > 0 ? "warning" : "default"}
          />
        </MetricGrid>

        <Table
          columns={columns}
          data={results ?? []}
          loading={isLoadingResults}
          emptyMessage={t(
            "workspace.noRuns",
            "No drift monitoring runs recorded.",
          )}
        />
      </Stack>
    </div>
  );
}

export { MonitoringVersionPage as VersionMonitoringTab };

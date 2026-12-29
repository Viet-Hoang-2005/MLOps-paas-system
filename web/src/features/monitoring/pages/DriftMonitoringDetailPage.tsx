import { routes } from "@/app/router/paths";
import { RouteFallback } from "@/app/router/RouteFallback";
import { summarizeDriftRuns } from "@/features/monitoring/driftMetrics";
import {
  useCancelDriftMonitoringRun,
  useDeleteDriftMonitoringJob,
  useDeleteDriftMonitoringRun,
  useDriftMonitor,
  useDriftMonitoringJobs,
  useProductionDataCount,
  useRenameDriftMonitor,
  useRenameDriftRun,
  useRunDriftMonitoringJob,
  type DriftMonitoringResult,
} from "@/features/monitoring/hooks/useDriftMonitoring";
import { useModelSelection } from "@/features/projects/hooks/useModelSelection";
import { EditableResourceName } from "@/shared/components/data-display/EditableResourceName";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card, CardSummary } from "@/shared/components/ui/Card";
import { Input } from "@/shared/components/ui/Input";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Loading } from "@/shared/components/feedback/Loading";
import { MetricGrid } from "@/shared/components/layout/MetricGrid";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Stack } from "@/shared/components/layout/Stack";
import { Title } from "@/shared/components/layout/Title";
import { Table } from "@/shared/components/data-display/Table";
import { TerminalViewer } from "@/shared/components/viewers/TerminalViewer";
import { useRuntimeLogStream } from "@/shared/hooks/useRuntimeLogStream";
import { formatDateTime, formatNumber } from "@/shared/i18n/formatters";
import { defaultDisplayName } from "@/shared/lib/resourceName";
import { toast } from "@/shared/lib/toastStore";
import type { ColumnDef } from "@tanstack/react-table";
import { Edit, LineChart, Play, Search, Square, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";

const DRIFT_TERMINAL_STATUSES = [
  "completed",
  "failed",
  "cancelled",
  "skipped",
] as const;

export default function DriftMonitoringDetailPage() {
  const { t, i18n } = useTranslation("monitoring");
  const { modelId, monitorId } = useParams<{
    modelId?: string;
    monitorId?: string;
  }>();
  const { selectedModel, loading: isModelLoading } = useModelSelection();
  const navigate = useNavigate();

  const effectiveModelId = modelId ?? selectedModel?.id;

  const {
    data: singleJob,
    isLoading: isLoadingSingleJob,
    isError: isMonitorError,
    refetch: refetchMonitor,
  } = useDriftMonitor(monitorId);
  const { data: jobs, isLoading: isLoadingJobs } = useDriftMonitoringJobs(
    isMonitorError && !singleJob ? effectiveModelId : undefined,
  );

  const activeJob =
    singleJob === null
      ? undefined
      : singleJob ?? jobs?.find((job) => job.id === monitorId);
  const projectIdForJob = activeJob?.project_id ?? effectiveModelId;

  const results = activeJob?.deletion_requested ? undefined : activeJob?.runs;

  const { data: productionDataCount } = useProductionDataCount(
    projectIdForJob,
    activeJob?.version_id,
  );

  const { mutate: deleteJob, isPending: isDeletingJob } =
    useDeleteDriftMonitoringJob();
  const { mutate: deleteRun, isPending: isDeletingRun } =
    useDeleteDriftMonitoringRun(activeJob?.id, projectIdForJob);
  const { mutateAsync: runJob, isPending: isRunning } =
    useRunDriftMonitoringJob();
  const { mutateAsync: cancelRun, isPending: isCancelling } =
    useCancelDriftMonitoringRun(activeJob?.id, projectIdForJob);
  const renameMonitor = useRenameDriftMonitor(projectIdForJob);
  const renameRun = useRenameDriftRun(activeJob?.id, projectIdForJob);

  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [runToDelete, setRunToDelete] = useState<DriftMonitoringResult | null>(
    null,
  );
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [runSearch, setRunSearch] = useState<string>("");

  const filteredResults = useMemo(() => {
    const list = results ?? [];
    const query = runSearch.trim().toLowerCase();
    if (!query) return list;
    return list.filter((item) => {
      const effectiveName =
        item.display_name || defaultDisplayName("drift", item.id);
      return (
        effectiveName.toLowerCase().includes(query) ||
        item.id.toLowerCase().includes(query)
      );
    });
  }, [results, runSearch]);

  const effectiveRunId = activeRunId ?? results?.[0]?.id ?? null;

  const stream = useRuntimeLogStream({
    source: effectiveRunId ? { kind: "drift", id: effectiveRunId } : null,
    enabled: Boolean(effectiveRunId && !activeJob?.deletion_requested),
    terminalStatuses: DRIFT_TERMINAL_STATUSES,
  });

  const activeRun = effectiveRunId
    ? (results?.find((r) => r.id === effectiveRunId) ?? results?.[0])
    : results?.[0];

  const currentRunStatus =
    (effectiveRunId && stream.status ? stream.status : null) ||
    activeRun?.status;

  const isRunActive = Boolean(
    isRunning ||
    (currentRunStatus &&
      ["pending", "queued", "running"].includes(currentRunStatus)),
  );

  const statusBadge = currentRunStatus ? (
    <Badge
      variant={
        currentRunStatus === "completed"
          ? activeRun?.has_drift
            ? "danger"
            : "success"
          : currentRunStatus === "failed"
            ? "danger"
            : ["pending", "queued", "running"].includes(currentRunStatus)
              ? "info"
              : "warning"
      }
    >
      {currentRunStatus === "completed"
        ? activeRun?.has_drift
          ? t("driftDetected")
          : t("healthy")
        : t(currentRunStatus)}
    </Badge>
  ) : undefined;

  useEffect(() => {
    if (
      stream.status &&
      DRIFT_TERMINAL_STATUSES.includes(
        stream.status as (typeof DRIFT_TERMINAL_STATUSES)[number],
      )
    ) {
      void refetchMonitor();
    }
  }, [refetchMonitor, stream.status]);

  const handleRunNow = async () => {
    if (!activeJob) return;
    try {
      const run = await runJob({
        id: activeJob.id,
        project_id: projectIdForJob ?? activeJob.project_id,
      });
      setActiveRunId(run.id);
    } catch {
      // Error handled by mutation toast
    }
  };

  const handleCancelRun = async () => {
    if (!activeJob) return;
    try {
      await cancelRun({
        monitorId: activeJob.id,
        runId: activeRun?.id ?? activeRunId ?? undefined,
      });
    } catch {
      // Error handled by mutation toast
    }
  };

  const handleViewReport = (runId: string) => {
    if (projectIdForJob) {
      navigate(
        `/dashboard/projects/${projectIdForJob}/monitoring/report/${runId}`,
      );
    }
  };

  const handleBack = () => {
    if (projectIdForJob) {
      navigate(`/dashboard/projects/${projectIdForJob}/monitoring`);
    } else {
      navigate(-1);
    }
  };

  const { totalRuns, driftRate } = summarizeDriftRuns(results);

  const latestRunRecords =
    results?.[0]?.production_records ??
    (results?.[0]?.summary as { production_records?: number; samples?: number })
      ?.production_records ??
    (results?.[0]?.summary as { production_records?: number; samples?: number })
      ?.samples;

  const productionCount = productionDataCount ?? latestRunRecords ?? 0;

  if (isModelLoading || isLoadingSingleJob || (isLoadingJobs && !activeJob)) {
    return <RouteFallback />;
  }

  const breadcrumbs = [
    {
      label: t("navigation.driftMonitoring", { ns: "common" }),
      to: projectIdForJob
        ? routes.projectMonitoring(projectIdForJob)
        : routes.monitoring,
    },
    {
      label: activeJob
        ? activeJob.display_name || defaultDisplayName("monitor", activeJob.id)
        : monitorId?.slice(0, 8) || t("detailTitle"),
    },
  ];

  if (!activeJob) {
    return (
      <PageStack fillHeight className="w-full">
        <PageHeader
          title={t("detailTitle")}
          description={t("detailDescription")}
          breadcrumbs={breadcrumbs}
          back
          onBack={handleBack}
        />
        <Placeholder
          title={t("title")}
          description={t("jobNotFound")}
          icon={<LineChart className="h-6 w-6" />}
          action={
            <Button size="md" onClick={handleBack}>
              {t("backToMonitoring")}
            </Button>
          }
        />
      </PageStack>
    );
  }

  if (activeJob.deletion_requested) {
    return (
      <PageStack fillHeight className="w-full">
        <PageHeader
          title={t("detailTitle")}
          description={t("detailDescription")}
          breadcrumbs={breadcrumbs}
          back
          onBack={handleBack}
        />
        <Placeholder>
          <Loading size="md" text={t("statuses.deleting", { ns: "common" })} />
        </Placeholder>
      </PageStack>
    );
  }

  const columns: ColumnDef<DriftMonitoringResult>[] = [
    {
      accessorKey: "display_name",
      header: t("fields.name", { ns: "common" }),
      cell: ({ row }) => {
        const item = row.original;
        const canOpen =
          item.status === "completed" &&
          Boolean(item.report_html_uri) &&
          Boolean(projectIdForJob);
        const name = item.display_name || defaultDisplayName("drift", item.id);
        return (
          <EditableResourceName
            mode="popover"
            name={name}
            isDefaultName={item.is_default_name ?? !item.display_name}
            editable={!activeJob.deletion_requested}
            to={
              canOpen
                ? `/dashboard/projects/${projectIdForJob}/monitoring/report/${item.id}`
                : undefined
            }
            isPending={renameRun.isPending}
            onSave={async (nextName) => {
              await renameRun.mutateAsync({
                runId: item.id,
                displayName: nextName,
              });
              toast.success(t("runNameUpdated"));
            }}
          />
        );
      },
    },
    {
      accessorKey: "id",
      header: t("runId"),
      cell: ({ row }) => (
        <div className="flex items-center gap-1.5">
          <ResourceId value={row.original.id} maxLength={8} />
          {row.original.status === "completed" &&
            row.original.report_html_uri && (
              <Button
                variant="link"
                size="inline"
                onClick={() => handleViewReport(row.original.id)}
              >
                {t("viewReport")}
              </Button>
            )}
        </div>
      ),
    },
    {
      accessorKey: "created_at",
      header: t("runAt"),
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-color-muted-foreground">
          {formatDateTime(row.original.created_at, i18n.language)}
        </span>
      ),
    },
    {
      id: "production_records",
      header: t("runProductionRecords"),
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
      header: t("driftScore"),
      cell: ({ row }) => (
        <span className="font-mono font-semibold">
          {row.original.drift_score == null
            ? t("statuses.none", { ns: "common" })
            : `${formatNumber(row.original.drift_score * 100, i18n.language, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`}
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
            {row.original.has_drift ? t("driftDetected") : t("healthy")}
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
          size="icon"
          variant="ghost"
          icon={<Trash2 className="h-4 w-4" />}
          className="text-color-danger hover:text-color-danger-hover"
          title={t("deleteRun")}
          aria-label={t("deleteRun")}
          onClick={() => setRunToDelete(row.original)}
        />
      ),
    },
  ];

  return (
    <PageStack fillHeight className="w-full">
      <PageHeader
        title={t("detailTitle")}
        description={t("detailDescription")}
        breadcrumbs={breadcrumbs}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <EditableResourceName
              name={
                activeJob.display_name ||
                defaultDisplayName("monitor", activeJob.id)
              }
              isDefaultName={
                activeJob.is_default_name ?? !activeJob.display_name
              }
              editable={!activeJob.deletion_requested}
              isPending={renameMonitor.isPending}
              onSave={async (nextName) => {
                await renameMonitor.mutateAsync({
                  id: activeJob.id,
                  displayName: nextName,
                });
                toast.success(t("monitorNameUpdated"));
              }}
            />
            <ResourceId value={activeJob.id} maxLength={8} />
          </div>
        }
        back
        onBack={handleBack}
      />
      <Card as="section" padding="lg" elevated className="flex flex-1 flex-col gap-page">
        <Stack gap="group">
          <Title
            title={t("configuration")}
            description={t("configurationDescription")}
            action={
              <div className="flex gap-2">
                <Button
                  size="icon"
                  variant="secondary"
                  aria-label={t("edit")}
                  title={t("edit")}
                  icon={<Edit className="h-5 w-5" />}
                  onClick={() =>
                    navigate(`/dashboard/monitoring/${activeJob.id}/edit`)
                  }
                />
                <Button
                  size="icon"
                  variant="secondary"
                  aria-label={t("delete")}
                  title={t("delete")}
                  icon={<Trash2 className="h-5 w-5" />}
                  onClick={() => setIsDeleteModalOpen(true)}
                />

                {isRunActive ? (
                  <Button
                    size="md"
                    variant="danger"
                    loading={isCancelling}
                    icon={<Square className="h-4 w-4 fill-current" />}
                    onClick={handleCancelRun}
                    className="ml-2"
                  >
                    {isCancelling ? t("cancelling") : t("cancelRun")}
                  </Button>
                ) : (
                  <Button
                    size="md"
                    loading={isRunning}
                    icon={<Play className="h-4 w-4" />}
                    onClick={handleRunNow}
                    className="ml-2"
                  >
                    {isRunning ? t("running") : t("run")}
                  </Button>
                )}
              </div>
            }
          />

          <MetricGrid>
            <CardSummary
              label={t("trigger")}
              value={formatNumber(activeJob.trigger_threshold, i18n.language)}
            />
            <CardSummary
              label={t("productionRecordsTotal")}
              value={formatNumber(productionCount, i18n.language)}
            />
            <CardSummary
              label={t("totalRuns")}
              value={formatNumber(totalRuns, i18n.language)}
            />
            <CardSummary
              label={t("driftDetectionRate")}
              value={
                driftRate == null
                  ? t("insufficientData")
                  : `${formatNumber(driftRate, i18n.language, { maximumFractionDigits: 1 })}%`
              }
            />
          </MetricGrid>

          <TerminalViewer
            key={effectiveRunId ?? "no-run"}
            title={t("console")}
            badge={statusBadge}
            logs={
              stream.error
                ? [...stream.logs, `Error: ${stream.error}`]
                : stream.logs
            }
            placeholder={t("noRuns")}
          />
        </Stack>

        <Stack gap="group" className="border-t border-border pt-page">
          <Title
            title={t("history")}
            description={t("historyDescription")}
            action={
              <div className="w-full sm:w-64">
                <Input
                  controlSize="md"
                  icon={<Search className="h-4 w-4" />}
                  aria-label={t("searchPlaceholder")}
                  placeholder={t("searchPlaceholder")}
                  value={runSearch}
                  onChange={(event) => setRunSearch(event.target.value)}
                />
              </div>
            }
          />
          <Table
            data={filteredResults}
            columns={columns}
            getRowId={(result) => result.id}
            pageSize={5}
            emptyMessage={t("noRuns")}
          />
        </Stack>
      </Card>

      <ConfirmDialog
        open={isDeleteModalOpen}
        title={t("deleteTitle")}
        description={t("deleteDescription")}
        confirmText={t("actions.delete", { ns: "common" })}
        tone="danger"
        loading={isDeletingJob}
        onConfirm={() => {
          deleteJob(
            {
              id: activeJob.id,
              project_id: projectIdForJob ?? activeJob.project_id,
            },
            {
              onSuccess: () => {
                setIsDeleteModalOpen(false);
                handleBack();
              },
            },
          );
        }}
        onCancel={() => setIsDeleteModalOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(runToDelete)}
        title={t("deleteRunTitle")}
        description={t("deleteRunDescription")}
        confirmText={t("actions.delete", { ns: "common" })}
        tone="danger"
        loading={isDeletingRun}
        onConfirm={() => {
          if (runToDelete) {
            deleteRun(runToDelete.id, {
              onSuccess: () => {
                setRunToDelete(null);
                if (activeRunId === runToDelete.id) {
                  setActiveRunId(null);
                }
              },
            });
          }
        }}
        onCancel={() => {
          if (!isDeletingRun) setRunToDelete(null);
        }}
      />
    </PageStack>
  );
}

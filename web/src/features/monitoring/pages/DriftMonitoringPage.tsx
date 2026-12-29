import { routes } from "@/app/router/paths";
import { ProjectPageSelect } from "@/features/projects/components/ProjectPageSelect";
import { useProjectVersions } from "@/features/versions/hooks/useProjectVersions";
import {
  useDeleteDriftMonitoringJob,
  useDriftMonitoringJobs,
  useRenameDriftMonitor,
  useRenameDriftRun,
  useRunDriftMonitoringJob,
  type DriftMonitoringJob,
  type DriftMonitoringResult,
} from "@/features/monitoring/hooks/useDriftMonitoring";
import { getApiErrorMessage } from "@/shared/api/errors";
import { EditableResourceName } from "@/shared/components/data-display/EditableResourceName";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { Table } from "@/shared/components/data-display/Table";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { FilterBar } from "@/shared/components/layout/FilterBar";
import { MetricGrid } from "@/shared/components/layout/MetricGrid";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { Stack } from "@/shared/components/layout/Stack";
import { PageTabs } from "@/shared/components/layout/PageTabs";
import { Title } from "@/shared/components/layout/Title";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card, CardSummary } from "@/shared/components/ui/Card";
import { Input } from "@/shared/components/ui/Input";
import { Select, type SelectOption } from "@/shared/components/ui/Select";
import { StatusBadge } from "@/shared/components/ui/StatusBadge";
import {
  formatDateTime,
  formatNumber,
  formatRelativeTime,
} from "@/shared/i18n/formatters";
import { defaultDisplayName } from "@/shared/lib/resourceName";
import { toast } from "@/shared/lib/toastStore";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Activity,
  AlertTriangle,
  Clock,
  Edit,
  Eye,
  History,
  LayoutGrid,
  LineChart,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";

interface FlattenedDriftRun {
  run: DriftMonitoringResult;
  monitor: DriftMonitoringJob;
}

export default function DriftMonitoringPage() {
  const { t, i18n } = useTranslation("monitoring");
  const { t: tCommon } = useTranslation("common");
  const { modelId = "" } = useParams<{ modelId: string }>();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();

  const rawTab = params.get("tab");
  const tab: "monitors" | "overview" | "history" =
    rawTab === "overview" || rawTab === "history" ? rawTab : "monitors";

  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [searchTerm, setSearchTerm] = useState<string>("");
  const [jobToDelete, setJobToDelete] = useState<DriftMonitoringJob | null>(
    null,
  );
  const [runningJobId, setRunningJobId] = useState<string | null>(null);

  const {
    data: jobs,
    isLoading: isLoadingJobs,
    error: jobsError,
  } = useDriftMonitoringJobs(modelId);

  const { data: projectVersions } = useProjectVersions(modelId);

  const {
    mutate: deleteJob,
    isPending: isDeleting,
    error: deleteError,
    reset: resetDelete,
  } = useDeleteDriftMonitoringJob();

  const { mutate: runJob } = useRunDriftMonitoringJob();
  const renameMonitor = useRenameDriftMonitor(modelId);
  const renameRun = useRenameDriftRun(undefined, modelId);

  const versionMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const v of projectVersions ?? []) {
      const vNum = v.version.startsWith("v") ? v.version : `v${v.version}`;
      map.set(v.id, vNum);
    }
    return map;
  }, [projectVersions]);

  const getMonitorTypeLabel = (name: string) => {
    if (name === "default" || name === "data_drift") {
      return t("monitorTypes.dataDrift");
    }
    if (name === "target_drift") {
      return t("monitorTypes.targetDrift");
    }
    if (name === "concept_drift") {
      return t("monitorTypes.conceptDrift");
    }
    return name;
  };

  const monitorList = useMemo(() => jobs ?? [], [jobs]);

  const flattenedRuns = useMemo<FlattenedDriftRun[]>(() => {
    const rows: FlattenedDriftRun[] = [];
    for (const monitor of monitorList) {
      for (const run of monitor.runs ?? []) {
        rows.push({ run, monitor });
      }
    }
    return rows.sort((a, b) =>
      b.run.created_at.localeCompare(a.run.created_at),
    );
  }, [monitorList]);

  const summary = useMemo(() => {
    let driftAlerts = 0;
    let failedRuns = 0;
    let lastCheckAt: string | null = null;
    for (const monitor of monitorList) {
      const latestCompleted = (monitor.runs ?? []).find(
        (run) => run.status === "completed" && typeof run.has_drift === "boolean",
      );
      if (latestCompleted?.has_drift) driftAlerts += 1;
      for (const run of monitor.runs ?? []) {
        if (run.status === "failed") failedRuns += 1;
        if (!lastCheckAt || run.created_at > lastCheckAt) {
          lastCheckAt = run.created_at;
        }
      }
    }
    return {
      monitors: monitorList.length,
      driftAlerts,
      failedRuns,
      lastCheckAt,
    };
  }, [monitorList]);

  const typeOptions = useMemo<SelectOption[]>(
    () => [
      { value: "all", label: t("monitorTypes.all") },
      { value: "data_drift", label: t("monitorTypes.dataDrift") },
      { value: "target_drift", label: t("monitorTypes.targetDrift") },
      { value: "concept_drift", label: t("monitorTypes.conceptDrift") },
    ],
    [t],
  );

  const filteredJobs = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return monitorList.filter((job) => {
      if (typeFilter === "data_drift") {
        if (job.name !== "default" && job.name !== "data_drift") return false;
      } else if (typeFilter !== "all" && job.name !== typeFilter) {
        return false;
      }
      if (!query) return true;
      const effectiveName =
        job.display_name || defaultDisplayName("monitor", job.id);
      return (
        effectiveName.toLowerCase().includes(query) ||
        job.id.toLowerCase().includes(query)
      );
    });
  }, [monitorList, typeFilter, searchTerm]);

  const handleRun = (job: DriftMonitoringJob) => {
    if (!modelId) return;
    setRunningJobId(job.id);
    runJob(
      { id: job.id, project_id: modelId },
      {
        onSettled: () => setRunningJobId(null),
      },
    );
  };

  const confirmDelete = () => {
    if (!jobToDelete || !modelId || isDeleting) return;
    deleteJob(
      { id: jobToDelete.id, project_id: modelId },
      {
        onSuccess: () => setJobToDelete(null),
      },
    );
  };

  const columns: ColumnDef<DriftMonitoringJob>[] = [
    {
      accessorKey: "display_name",
      header: tCommon("fields.name"),
      cell: ({ row }) => {
        const job = row.original;
        const name = job.display_name || defaultDisplayName("monitor", job.id);
        return (
          <EditableResourceName
            mode="popover"
            name={name}
            isDefaultName={job.is_default_name ?? !job.display_name}
            editable={!job.deletion_requested}
            to={routes.projectMonitoringDetail(modelId, job.id)}
            isPending={renameMonitor.isPending}
            onSave={async (nextName) => {
              await renameMonitor.mutateAsync({
                id: job.id,
                displayName: nextName,
              });
              toast.success(t("monitorNameUpdated"));
            }}
          />
        );
      },
    },
    {
      accessorKey: "id",
      header: t("driftJobId"),
      cell: ({ row }) => <ResourceId value={row.original.id} maxLength={8} />,
    },
    {
      accessorKey: "version_id",
      header: t("modelVersion"),
      cell: ({ row }) => {
        const displayVersion =
          versionMap.get(row.original.version_id) ??
          `v${row.original.version_id.slice(0, 8)}`;
        return (
          <span className="font-mono text-style-body font-medium">
            {displayVersion}
          </span>
        );
      },
    },
    {
      id: "monitor_type",
      header: t("monitorType"),
      cell: ({ row }) => (
        <span className="text-style-body">
          {getMonitorTypeLabel(row.original.name)}
        </span>
      ),
    },
    {
      accessorKey: "created_at",
      header: tCommon("fields.createdAt"),
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-color-muted-foreground">
          {formatDateTime(row.original.created_at, i18n.language)}
        </span>
      ),
    },
    {
      accessorKey: "is_active",
      header: tCommon("fields.status"),
      cell: ({ row }) =>
        row.original.deletion_requested ? (
          <Badge variant="warning">{tCommon("statuses.deleting")}</Badge>
        ) : (
          <Badge variant={row.original.is_active ? "success" : "neutral"}>
            {row.original.is_active
              ? tCommon("statuses.active")
              : tCommon("statuses.archived")}
          </Badge>
        ),
    },
    {
      id: "actions",
      header: tCommon("fields.actions"),
      enableSorting: false,
      cell: ({ row }) => {
        const job = row.original;
        const isRunningThis = runningJobId === job.id;
        const actionsDisabled = isDeleting || job.deletion_requested;
        return (
          <div className="flex flex-wrap items-center gap-1">
            <Button
              size="icon"
              variant="ghost"
              loading={isRunningThis}
              disabled={isRunningThis || actionsDisabled}
              icon={<Play className="h-4 w-4" />}
              title={t("actionTooltips.run")}
              aria-label={t("actionTooltips.run")}
              onClick={() => handleRun(job)}
            />
            <Button
              size="icon"
              variant="ghost"
              disabled={actionsDisabled}
              icon={<Edit className="h-4 w-4" />}
              title={t("actionTooltips.edit")}
              aria-label={t("actionTooltips.edit")}
              onClick={() => navigate(routes.editMonitoring(job.id))}
            />
            <Button
              size="icon"
              variant="ghost"
              disabled={actionsDisabled}
              icon={<Trash2 className="h-4 w-4" />}
              className="text-color-danger hover:text-color-danger-hover"
              title={t("actionTooltips.delete")}
              aria-label={t("actionTooltips.delete")}
              onClick={() => {
                resetDelete();
                setJobToDelete(job);
              }}
            />
          </div>
        );
      },
    },
  ];

  const runHistoryColumns: ColumnDef<FlattenedDriftRun>[] = [
    {
      id: "run_name",
      header: tCommon("fields.name"),
      cell: ({ row }) => {
        const { run, monitor } = row.original;
        const canOpen =
          run.status === "completed" && Boolean(run.report_html_uri);
        const name = run.display_name || defaultDisplayName("drift", run.id);
        return (
          <EditableResourceName
            mode="popover"
            name={name}
            isDefaultName={run.is_default_name ?? !run.display_name}
            editable={!monitor.deletion_requested}
            to={
              canOpen ? routes.projectMonitoringReport(modelId, run.id) : undefined
            }
            isPending={renameRun.isPending}
            onSave={async (nextName) => {
              await renameRun.mutateAsync({
                runId: run.id,
                displayName: nextName,
              });
              toast.success(t("runNameUpdated"));
            }}
          />
        );
      },
    },
    {
      id: "run_id",
      header: t("runId"),
      cell: ({ row }) => <ResourceId value={row.original.run.id} maxLength={8} />,
    },
    {
      id: "monitor",
      header: t("monitorType"),
      cell: ({ row }) => {
        const { monitor } = row.original;
        const monitorName =
          monitor.display_name || defaultDisplayName("monitor", monitor.id);
        return (
          <div className="flex flex-col">
            <span className="text-style-body-strong text-color-foreground">
              {monitorName}
            </span>
            <span className="text-style-caption text-color-muted-foreground">
              {getMonitorTypeLabel(monitor.name)}
            </span>
          </div>
        );
      },
    },
    {
      id: "version",
      header: t("modelVersion"),
      cell: ({ row }) => (
        <span className="font-mono text-style-body">
          {versionMap.get(row.original.monitor.version_id) ??
            `v${row.original.monitor.version_id.slice(0, 8)}`}
        </span>
      ),
    },
    {
      id: "status",
      header: tCommon("fields.status"),
      cell: ({ row }) => {
        const { run } = row.original;
        if (run.status === "completed") {
          return (
            <Badge variant={run.has_drift ? "danger" : "success"}>
              {run.has_drift ? t("driftDetected") : t("healthy")}
            </Badge>
          );
        }
        return <StatusBadge status={run.status} />;
      },
    },
    {
      id: "score",
      header: t("driftScore"),
      cell: ({ row }) => (
        <span className="font-mono">
          {row.original.run.drift_score == null
            ? "—"
            : `${formatNumber(row.original.run.drift_score * 100, i18n.language, { maximumFractionDigits: 1 })}%`}
        </span>
      ),
    },
    {
      id: "created_at",
      header: t("runAt"),
      cell: ({ row }) => (
        <span className="text-color-muted-foreground">
          {formatDateTime(row.original.run.created_at, i18n.language)}
        </span>
      ),
    },
    {
      id: "actions",
      header: tCommon("fields.actions"),
      enableSorting: false,
      cell: ({ row }) => {
        const { run } = row.original;
        const canOpen =
          run.status === "completed" && Boolean(run.report_html_uri);
        return (
          <Button
            size="sm"
            variant="secondary"
            icon={<Eye className="h-3.5 w-3.5" />}
            disabled={!canOpen}
            onClick={() =>
              navigate(routes.projectMonitoringReport(modelId, run.id))
            }
          >
            {t("viewReport")}
          </Button>
        );
      },
    },
  ];

  return (
    <PageStack>
      <PageHeader
        title={t("title")}
        description={t("pageDescription")}
        actions={<ProjectPageSelect />}
      />

      <MetricGrid>
        <CardSummary
          label={t("summary.monitors")}
          value={formatNumber(summary.monitors, i18n.language)}
          icon={<Activity className="h-5 w-5" />}
        />
        <CardSummary
          label={t("summary.driftAlerts")}
          value={formatNumber(summary.driftAlerts, i18n.language)}
          icon={<AlertTriangle className="h-5 w-5" />}
          tone={summary.driftAlerts > 0 ? "warning" : "default"}
        />
        <CardSummary
          label={t("summary.lastCheck")}
          value={
            summary.lastCheckAt
              ? formatRelativeTime(summary.lastCheckAt, i18n.language)
              : t("summary.never")
          }
          icon={<Clock className="h-5 w-5" />}
        />
        <CardSummary
          label={t("summary.failedRuns")}
          value={formatNumber(summary.failedRuns, i18n.language)}
          icon={<XCircle className="h-5 w-5" />}
          tone={summary.failedRuns > 0 ? "error" : "default"}
        />
      </MetricGrid>

      <PageTabs
        bordered
        tabs={[
          {
            label: t("tabs.monitors"),
            icon: LineChart,
            isActive: tab === "monitors",
            onClick: () => setParams({ tab: "monitors" }),
          },
          {
            label: t("tabs.overview"),
            icon: LayoutGrid,
            isActive: tab === "overview",
            onClick: () => setParams({ tab: "overview" }),
          },
          {
            label: t("tabs.history"),
            icon: History,
            isActive: tab === "history",
            onClick: () => setParams({ tab: "history" }),
          },
        ]}
      />

      {Boolean(jobsError) && (
        <Callout
          variant="danger"
          description={getApiErrorMessage(jobsError, t("failed"))}
        />
      )}

      {tab === "monitors" && (
        <Stack>
          <FilterBar
            hasActiveFilters={
              typeFilter !== "all" || Boolean(searchTerm.trim())
            }
            onReset={() => {
              setTypeFilter("all");
              setSearchTerm("");
            }}
            actions={
              <Button
                size="md"
                icon={<Plus className="h-4 w-4" />}
                onClick={() => navigate(routes.newMonitoring(modelId))}
              >
                {t("createDriftMonitor")}
              </Button>
            }
          >
            <div className="w-full sm:w-64">
              <Input
                controlSize="md"
                icon={<Search className="h-4 w-4" />}
                aria-label={t("searchPlaceholder")}
                placeholder={t("searchPlaceholder")}
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
              />
            </div>
            <div className="w-full sm:w-60">
              <Select
                size="md"
                className="text-style-body"
                value={typeFilter}
                onChange={setTypeFilter}
                options={typeOptions}
                placeholder={t("filterMonitorType")}
              />
            </div>
          </FilterBar>

          <Table
            columns={columns}
            data={filteredJobs}
            loading={isLoadingJobs}
            emptyMessage={t("noMonitors")}
          />
        </Stack>
      )}

      {tab === "overview" && (
        <Stack gap="group">
          <Title
            title={t("overviewCardsTitle")}
            description={t("overviewCardsDesc")}
            action={
              <Button
                asChild
                size="md"
                variant="primary"
                icon={<RefreshCw className="h-4 w-4" />}
              >
                <Link to={routes.projectCt(modelId)}>{t("openCt")}</Link>
              </Button>
            }
          />
          {monitorList.length === 0 ? (
            <Placeholder
              icon={<LineChart className="h-6 w-6" />}
              title={t("noMonitors")}
              action={
                <Button
                  size="md"
                  icon={<Plus className="h-4 w-4" />}
                  onClick={() => navigate(routes.newMonitoring(modelId))}
                >
                  {t("createDriftMonitor")}
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 gap-section md:grid-cols-2">
              {monitorList.map((monitor) => {
                const latest = (monitor.runs ?? []).find(
                  (run) => run.status === "completed",
                );
                return (
                  <Card
                    key={monitor.id}
                    padding="md"
                    className="flex flex-col justify-between gap-section"
                  >
                    <div className="flex items-start justify-between gap-group">
                      <div className="flex flex-col gap-tight">
                        <p className="text-style-section-title text-color-foreground">
                          {monitor.display_name ||
                            defaultDisplayName("monitor", monitor.id)}
                        </p>
                        <p className="font-mono text-style-body text-color-muted-foreground">
                          {getMonitorTypeLabel(monitor.name)} ·{" "}
                          {versionMap.get(monitor.version_id) ??
                            `v${monitor.version_id.slice(0, 8)}`}
                        </p>
                      </div>
                      {latest ? (
                        <Badge
                          variant={latest.has_drift ? "danger" : "success"}
                        >
                          {latest.has_drift ? t("driftDetected") : t("healthy")}
                        </Badge>
                      ) : (
                        <Badge variant="neutral">{t("summary.never")}</Badge>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-inline">
                      <span className="text-style-caption text-color-muted-foreground">
                        {latest
                          ? formatRelativeTime(latest.created_at, i18n.language)
                          : t("noRuns")}
                      </span>
                      <Button
                        asChild
                        size="sm"
                        variant="secondary"
                      >
                        <Link
                          to={routes.projectMonitoringDetail(
                            modelId,
                            monitor.id,
                          )}
                        >
                          {t("viewDetails")}
                        </Link>
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </Stack>
      )}

      {tab === "history" && (
        <Table
          columns={runHistoryColumns}
          data={flattenedRuns}
          getRowId={(row) => row.run.id}
          loading={isLoadingJobs}
          emptyMessage={t("runHistoryEmpty")}
        />
      )}

      <ConfirmDialog
        open={Boolean(jobToDelete)}
        title={t("deleteTitle")}
        description={
          <div className="flex flex-col gap-group">
            <p>{t("deleteDescription")}</p>
            {Boolean(deleteError) && (
              <Callout
                variant="danger"
                description={getApiErrorMessage(deleteError, t("failed"))}
              />
            )}
          </div>
        }
        confirmText={tCommon("actions.delete")}
        tone="danger"
        loading={isDeleting}
        onConfirm={confirmDelete}
        onCancel={() => {
          if (!isDeleting) setJobToDelete(null);
        }}
      />
    </PageStack>
  );
}

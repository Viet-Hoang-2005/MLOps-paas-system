import { routes } from "@/app/router/paths";
import {
  useDriftReportData,
  useRenameDriftRun,
} from "@/features/monitoring/hooks/useDriftMonitoring";
import { ModelSelectionContext } from "@/features/projects/hooks/useModelSelection";
import { useDocumentTitle } from "@/shared/hooks/useDocumentTitle";
import { DriftDistributionModal } from "@/features/monitoring/components/DriftDistributionModal";
import type { DriftColumnReport } from "@/features/monitoring/types";
import { EditableResourceName } from "@/shared/components/data-display/EditableResourceName";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { CardSummary } from "@/shared/components/ui/Card";
import { Callout } from "@/shared/components/feedback/Callout";
import { Loading } from "@/shared/components/feedback/Loading";
import { MetricGrid } from "@/shared/components/layout/MetricGrid";
import { PageHeader } from "@/shared/components/layout/PageHeader";
import { PageStack } from "@/shared/components/layout/PageStack";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Search } from "@/shared/components/ui/Search";
import { Select } from "@/shared/components/ui/Select";
import { Table } from "@/shared/components/data-display/Table";
import { formatNumber } from "@/shared/i18n/formatters";
import { defaultDisplayName } from "@/shared/lib/resourceName";
import { toast } from "@/shared/lib/toastStore";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Activity,
  Columns3,
  Database,
  Download,
  Eye,
  Gauge,
} from "lucide-react";
import { useContext, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";

export default function DriftReportPage() {
  const { modelId, runId } = useParams<{ modelId: string; runId: string }>();
  const { t, i18n } = useTranslation("monitoring");
  const selectedModel = useContext(ModelSelectionContext)?.selectedModel ?? null;

  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [selectedColumn, setSelectedColumn] =
    useState<DriftColumnReport | null>(null);

  const { data, isLoading, error } = useDriftReportData(runId);
  const renameRun = useRenameDriftRun(data?.monitor_id, modelId);

  useDocumentTitle(
    data && runId
      ? [
          data.display_name || defaultDisplayName("drift", runId),
          selectedModel?.name ?? t("pageTitles.driftReport", { ns: "common" }),
        ]
      : null,
  );

  const handleDownloadFile = async (
    fileUrl: string | null | undefined,
    fileName: string,
  ) => {
    if (!fileUrl) return;
    try {
      const response = await fetch(fileUrl);
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch {
      window.open(fileUrl, "_blank");
    }
  };

  const columnsList = data?.columns;

  const filteredColumns = useMemo(() => {
    if (!columnsList) return [];
    return columnsList.filter((col) => {
      if (
        searchTerm &&
        !col.column_name.toLowerCase().includes(searchTerm.toLowerCase().trim())
      ) {
        return false;
      }
      if (statusFilter === "drifted" && !col.drift_detected) return false;
      if (statusFilter === "healthy" && col.drift_detected) return false;
      if (typeFilter === "num" && col.column_type !== "num") return false;
      if (typeFilter === "cat" && col.column_type !== "cat") return false;
      return true;
    });
  }, [columnsList, searchTerm, statusFilter, typeFilter]);

  const numCount =
    data?.columns.filter((c) => c.column_type === "num").length ?? 0;
  const catCount =
    data?.columns.filter((c) => c.column_type === "cat").length ?? 0;

  const columns: ColumnDef<DriftColumnReport>[] = useMemo(
    () => [
      {
        accessorKey: "column_name",
        header: t("reportPage.columns.featureName"),
        cell: ({ row }) => (
          <span className="text-style-body-strong text-color-foreground">
            {row.original.column_name}
          </span>
        ),
      },
      {
        accessorKey: "column_type",
        header: t("reportPage.columns.type"),
        cell: ({ row }) => (
          <Badge variant="neutral">
            {row.original.column_type === "num"
              ? t("reportPage.numerical")
              : t("reportPage.categorical")}
          </Badge>
        ),
      },
      {
        accessorKey: "stattest_name",
        header: t("reportPage.columns.statTest"),
        cell: ({ row }) => (
          <span className="text-style-body text-color-foreground">
            {row.original.stattest_name}
          </span>
        ),
      },
      {
        accessorKey: "stattest_threshold",
        header: t("reportPage.columns.threshold"),
        cell: ({ row }) => (
          <span className="text-style-code-sm text-color-foreground">
            {row.original.stattest_threshold.toFixed(2)}
          </span>
        ),
      },
      {
        accessorKey: "drift_score",
        header: t("reportPage.columns.driftScore"),
        cell: ({ row }) => (
          <span className="text-style-code-sm text-color-foreground font-semibold">
            {row.original.drift_score.toFixed(4)}
          </span>
        ),
      },
      {
        accessorKey: "drift_detected",
        header: t("fields.status", { ns: "common" }),
        cell: ({ row }) => (
          <Badge variant={row.original.drift_detected ? "danger" : "success"}>
            {row.original.drift_detected
              ? t("reportPage.driftDetected")
              : t("reportPage.noDrift")}
          </Badge>
        ),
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
            onClick={() => setSelectedColumn(row.original)}
          >
            {t("reportPage.viewDistribution")}
          </Button>
        ),
      },
    ],
    [t],
  );

  return (
    <PageStack>
      <PageHeader
        title={t("reportPage.title")}
        description={t("reportPage.description")}
        breadcrumbs={[
          {
            label: t("navigation.driftMonitoring", { ns: "common" }),
            to: modelId ? routes.projectMonitoring(modelId) : routes.monitoring,
          },
          {
            label:
              data?.display_name ||
              (runId ? runId.slice(0, 8) : t("reportPage.title")),
          },
        ]}
        actions={
          runId && data ? (
            <EditableResourceName
              name={data.display_name || defaultDisplayName("drift", runId)}
              isDefaultName={data.is_default_name ?? !data.display_name}
              isPending={renameRun.isPending}
              onSave={async (nextName) => {
                await renameRun.mutateAsync({
                  runId,
                  displayName: nextName,
                });
                toast.success(t("runNameUpdated"));
              }}
            />
          ) : undefined
        }
        back
      />

      {isLoading ? (
        <Loading size="lg" text={t("reportPage.loading")} className="py-24" />
      ) : error || !data ? (
        <Placeholder variant="error" description={t("reportPage.loadFailed")} />
      ) : (
        <>
          <Callout
            variant={data.dataset_drift ? "warning" : "success"}
            title={
              data.dataset_drift
                ? t("reportPage.verdictDriftTitle", {
                    drifted: data.number_of_drifted_columns,
                    total: data.number_of_columns,
                  })
                : t("reportPage.verdictHealthyTitle", {
                    total: data.number_of_columns,
                  })
            }
            description={t(
              data.dataset_drift
                ? "reportPage.verdictDriftDesc"
                : "reportPage.verdictHealthyDesc",
            )}
            action={
              <div className="flex flex-wrap items-center gap-2">
                {data.dataset_drift && (
                  <Button
                    size="md"
                    variant="primary"
                    onClick={() => setStatusFilter("drifted")}
                  >
                    {t("reportPage.viewAffectedFeatures")}
                  </Button>
                )}
                {modelId && (
                  <Button asChild size="md" variant="primary">
                    <Link to={routes.projectCt(modelId)}>
                      {t("reportPage.viewCtEvidence")}
                    </Link>
                  </Button>
                )}
              </div>
            }
          />

          {/* Top 4 KPI Summary Cards */}
          <MetricGrid>
            <CardSummary
              label={t("reportPage.datasetDrift")}
              tone={data.dataset_drift ? "error" : "success"}
              icon={<Activity className="h-5 w-5" />}
              value={
                <span
                  className={
                    data.dataset_drift
                      ? "text-color-danger"
                      : "text-color-success"
                  }
                >
                  {data.dataset_drift
                    ? t("reportPage.driftDetected")
                    : t("reportPage.noDrift")}
                </span>
              }
              helper={`${data.number_of_drifted_columns} / ${data.number_of_columns} ${t("reportPage.driftedFeatures").toLowerCase()}`}
            />

            <CardSummary
              label={t("reportPage.driftScore")}
              tone={data.dataset_drift ? "warning" : "default"}
              icon={<Gauge className="h-5 w-5" />}
              value={`${(data.drift_score * 100).toFixed(1)}%`}
              helper={`${t("reportPage.threshold")}: ${(data.drift_share * 100).toFixed(0)}%`}
            />

            <CardSummary
              label={t("reportPage.featuresBreakdown")}
              icon={<Columns3 className="h-5 w-5" />}
              value={data.number_of_columns}
              helper={`${numCount} ${t("reportPage.numerical").toLowerCase()} • ${catCount} ${t("reportPage.categorical").toLowerCase()}`}
            />

            <CardSummary
              label={t("reportPage.sampleSizes")}
              tone="info"
              icon={<Database className="h-5 w-5" />}
              value={formatNumber(data.production_records, i18n.language)}
              helper={`${t("reportPage.dataQuality")}: ${data.data_quality?.status === "healthy" ? t("reportPage.schemaHealthy") : "Alert"}`}
            />
          </MetricGrid>

          {/* Filter toolbar & Features Table */}
          <div className="flex flex-col gap-section">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap gap-3">
                <div className="w-full sm:w-40">
                  <Select
                    size="md"
                    className="text-style-body"
                    value={typeFilter}
                    onChange={setTypeFilter}
                    options={[
                      { value: "all", label: t("reportPage.allTypes") },
                      { value: "num", label: t("reportPage.numerical") },
                      { value: "cat", label: t("reportPage.categorical") },
                    ]}
                    placeholder={t("reportPage.filterType")}
                  />
                </div>
                <div className="w-full sm:w-40">
                  <Select
                    size="md"
                    className="text-style-body"
                    value={statusFilter}
                    onChange={setStatusFilter}
                    options={[
                      { value: "all", label: t("reportPage.allStatuses") },
                      {
                        value: "drifted",
                        label: t("reportPage.driftedOnly"),
                      },
                      {
                        value: "healthy",
                        label: t("reportPage.healthyOnly"),
                      },
                    ]}
                    placeholder={t("reportPage.filterStatus")}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-3 sm:flex-row">
                <Search
                  wrapperClassName="w-full sm:w-72"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  onClear={() => setSearchTerm("")}
                  placeholder={t("reportPage.searchPlaceholder")}
                />

                {data?.artifacts?.html_url && (
                  <Button
                    size="md"
                    variant="secondary"
                    icon={<Download className="h-4 w-4" />}
                    onClick={() =>
                      handleDownloadFile(
                        data.artifacts.html_url,
                        `drift-report-${data.run_id}.html`,
                      )
                    }
                  >
                    {t("reportPage.downloadHtml")}
                  </Button>
                )}
              </div>
            </div>

            <Table
              data={filteredColumns}
              columns={columns}
              pageSize={15}
              emptyMessage={t("reportPage.noFeaturesFound")}
            />
          </div>

          {/* Modal for viewing distribution */}
          <DriftDistributionModal
            column={selectedColumn}
            onClose={() => setSelectedColumn(null)}
          />
        </>
      )}
    </PageStack>
  );
}

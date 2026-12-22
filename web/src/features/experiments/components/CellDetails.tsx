import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { routes } from "@/app/router/paths";
import { Chart } from "@/shared/components/data-display/Chart";
import { InfoItem } from "@/shared/components/data-display/InfoItem";
import { Table } from "@/shared/components/data-display/Table";
import { Loading } from "@/shared/components/feedback/Loading";
import { Title } from "@/shared/components/layout/Title";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { CopyButton } from "@/shared/components/ui/CopyButton";
import {
  measured,
  numberText,
  policyName,
} from "@/features/experiments/metrics";
import { useCell } from "@/features/experiments/hooks/useBenchmarks";
import { CandidateDetail } from "./BenchmarkEvidence";
import { ReportError } from "./ReportMeta";

export function CellDetails({ id, cellId }: { id: string; cellId: string }) {
  const { t, i18n } = useTranslation("experiments");
  const query = useCell(id, cellId);
  const timeline = useMemo(
    () => query.data?.timeline ?? [],
    [query.data?.timeline],
  );

  const chartSeries = useMemo(
    () => [
      {
        name: t("error"),
        color: "text-color-chart-4",
        fillColor: "fill-chart-4",
        showPoints: true,
        data: timeline.map((row) => ({
          timestamp: row.ordinal,
          value: row.error,
        })),
      },
      {
        name: t("cbpe"),
        color: "text-color-chart-2",
        fillColor: "fill-chart-2",
        data: timeline.map((row) => ({
          timestamp: row.ordinal,
          value: row.cbpe,
        })),
      },
      {
        name: t("atc"),
        color: "text-color-chart-3",
        fillColor: "fill-chart-3",
        strokeDasharray: "3 3",
        data: timeline.map((row) => ({
          timestamp: row.ordinal,
          value: row.atc,
        })),
      },
    ],
    [timeline, t],
  );

  if (query.isPending) return <Loading className="min-h-64" />;
  if (query.isError)
    return <ReportError error={query.error} retry={query.refetch} />;
  const { cell, ct_run_url } = query.data;
  const run = ct_run_url?.match(
    /^\/api\/projects\/([\w-]+)\/ct\/maintenance-runs\/([\w-]+)\/$/,
  );
  const format = (value: number | null) =>
    numberText(value, i18n.language, t("undefined"));
  const candidate = measured(cell);

  return (
    <div className="flex flex-col min-w-0 gap-page">
      <Card padding="md" className="flex flex-col gap-section">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <InfoItem
            label={t("episode")}
            value={<code className="font-mono text-style-code-sm">{cell.episode}</code>}
          />
          <InfoItem label={t("seed")} value={cell.seed} valueClassName="text-style-body-strong" />
          <InfoItem
            label={t("policy")}
            value={policyName(cell.policy, cell.ablation)}
            valueClassName="text-style-body-strong"
          />
          <InfoItem
            label={t("manifest")}
            value={
              <span className="inline-flex min-w-0 items-center gap-1">
                <code className="font-mono break-all text-style-code-sm">
                  {cell.manifest_sha256}
                </code>
                <CopyButton value={cell.manifest_sha256} className="h-6 w-6 shrink-0" />
              </span>
            }
          />
          <InfoItem
            label={t("design")}
            value={
              <span className="inline-flex min-w-0 items-center gap-1">
                <code className="font-mono break-all text-style-code-sm">
                  {cell.design_sha256}
                </code>
                <CopyButton value={cell.design_sha256} className="h-6 w-6 shrink-0" />
              </span>
            }
          />
          {candidate && (
            <InfoItem
              label={t("evidence.candidate")}
              value={
                <span className="inline-flex min-w-0 items-center gap-1">
                  <code className="font-mono break-all text-style-code-sm">
                    {candidate.version}
                  </code>
                  <CopyButton value={candidate.version} className="h-6 w-6 shrink-0" />
                </span>
              }
            />
          )}
        </div>
        {run && (
          <div>
            <Button asChild variant="link" size="inline">
              <Link to={routes.projectCt(run[1]) + "?tab=runs&id=" + run[2]}>
                {t("run")}
              </Link>
            </Button>
          </div>
        )}
      </Card>

      {candidate && (
        <Card padding="md">
          <CandidateDetail cell={cell} />
        </Card>
      )}

      <Card padding="md" className="flex flex-col gap-section">
        <Title
          title={t("timeline")}
          description={(["cbpe", "atc"] as const)
            .map(
              (key) =>
                `${t("metrics." + key + "_mae")} ${format(cell[`${key}_mae`])} ${t("sampleSize", {
                  n: timeline.filter(
                    (row) => row[key] !== null && row.error !== null,
                  ).length,
                })}`,
            )
            .join(" · ")}
          className="mb-0"
        />
        {!candidate && (
          <p className="text-style-caption text-color-muted-foreground">
            {t("recovery")}
          </p>
        )}
        {timeline.length >= 2 && (
          <Chart
            series={chartSeries}
            showLegend
            height={180}
            valueFormatter={(v) => format(v)}
            timeFormatter={(ts) => `W${Math.round(ts)}`}
          />
        )}
        <Table
          data={timeline}
          stickyFirstColumn
          pageSize={timeline.length > 15 ? 15 : undefined}
          columns={[
            { header: t("ordinal"), accessorKey: "ordinal" },
            ...(candidate?.future.length
              ? [
                  {
                    header: t("evidence.updatedError"),
                    accessorFn: (row: (typeof timeline)[number]) =>
                      format(
                        candidate.future.find((w) => w.ordinal === row.ordinal)
                          ?.error ?? null,
                      ),
                    enableSorting: false,
                  },
                ]
              : []),
            { header: t("rows"), accessorKey: "rows" },
            { header: t("positives"), accessorKey: "positives" },
            { header: t("stressed_rows"), accessorKey: "stressed_rows" },
            {
              header: t("harm"),
              cell: ({ row }) => t(row.original.harm ? "yes" : "no"),
            },
            ...(["error", "cbpe", "atc", "primary", "brier"] as const).map(
              (key) => ({
                header: t(key === "primary" ? "metrics.primary" : key),
                accessorFn: (row: (typeof timeline)[number]) =>
                  format(row[key]),
                enableSorting: false,
              }),
            ),
          ]}
        />
      </Card>
    </div>
  );
}

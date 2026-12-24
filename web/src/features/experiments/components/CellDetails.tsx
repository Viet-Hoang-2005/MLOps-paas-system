import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { routes } from "@/app/router/paths";
import { Chart } from "@/shared/components/data-display/Chart";
import { InfoItem } from "@/shared/components/data-display/InfoItem";
import { Table } from "@/shared/components/data-display/Table";
import { Loading } from "@/shared/components/feedback/Loading";
import { Stack } from "@/shared/components/layout/Stack";
import { Title } from "@/shared/components/layout/Title";
import { Button } from "@/shared/components/ui/Button";
import { Card, CardContent, CardHeader } from "@/shared/components/ui/Card";
import { CopyButton } from "@/shared/components/ui/CopyButton";
import {
  measured,
  numberText,
  policyName,
} from "@/features/experiments/metrics";
import { useCell } from "@/features/experiments/hooks/useBenchmarks";
import { ReportError } from "./ReportMeta";

function formatRunTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getHours())}/${pad(date.getMinutes())}/${pad(date.getSeconds())} : ${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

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
      <Card>
        <CardHeader className="border-b border-border pb-4">
          <Title
            title={`${policyName(cell.policy, cell.ablation)} · ${cell.scenario} / ${cell.variant} · ${t("seed")} ${cell.seed}`}
            description={
              candidate?.measured_at
                ? formatRunTimestamp(candidate.measured_at)
                : undefined
            }
          />
        </CardHeader>
        <CardContent className="flex flex-col gap-page">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <InfoItem
            label={t("episode")}
            value={cell.episode}
          />
          <InfoItem
            label={t("seed")}
            value={cell.seed}
          />
          <InfoItem
            label={t("policy")}
            value={policyName(cell.policy, cell.ablation)}
          />
          <InfoItem
            label={t("manifest")}
            value={
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <code className="font-mono text-style-body-strong break-all">
                  {cell.manifest_sha256}
                </code>
                <CopyButton value={cell.manifest_sha256} className="h-6 w-6 shrink-0" />
              </span>
            }
          />
          <InfoItem
            label={t("design")}
            value={
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <code className="font-mono text-style-body-strong break-all">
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
                  <code className="font-mono break-all text-style-body-strong">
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
        </CardContent>
      </Card>

      <Card padding="md" gap="group">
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
        />
        <Stack gap="page">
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
        </Stack>
      </Card>
    </div>
  );
}

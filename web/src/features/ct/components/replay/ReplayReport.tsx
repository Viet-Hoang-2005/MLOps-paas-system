import { useMemo } from "react";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import {
  CtStatusBadge,
} from "@/features/ct/components/CtContent";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import type { CtStatus } from "@/features/ct/status";
import { Chart } from "@/shared/components/data-display/Chart";
import { InfoItem } from "@/shared/components/data-display/InfoItem";
import { Table } from "@/shared/components/data-display/Table";
import { Callout } from "@/shared/components/feedback/Callout";
import { Stack } from "@/shared/components/layout/Stack";
import { Title } from "@/shared/components/layout/Title";
import { Button } from "@/shared/components/ui/Button";
import { Card, CardContent, CardHeader } from "@/shared/components/ui/Card";
import { Candidate } from "./Candidate";
import type { ReplayReportView } from "@/features/ct/workspaceTypes";

export function ReplayReport({
  payload: { report, details },
  exportReport,
  exporting,
}: {
  payload: ReplayReportView;
  exportReport: (format: "json" | "csv") => void;
  exporting: boolean;
}) {
  const { t, date, number, percent } = useCtFormatters();
  const clock = details.label_clock;
  const windowDetails = useMemo(
    () => new Map(details.windows.map((row) => [row.ordinal, row])),
    [details.windows],
  );
  const samples = report.windows.reduce((total, row) => total + row.samples, 0);
  const labels = report.windows.reduce(
    (total, row) => total + row.labels_observed,
    0,
  );

  const errorChartSeries = useMemo(() => {
    const observed = report.windows.map((row) => ({
      timestamp: row.ordinal,
      value: row.quality?.value ?? null,
    }));
    const cbpe = report.windows.map((row) => ({
      timestamp: row.ordinal,
      value: windowDetails.get(row.ordinal)?.cbpe_error ?? null,
    }));
    const atc = report.windows.map((row) => ({
      timestamp: row.ordinal,
      value: windowDetails.get(row.ordinal)?.atc_error ?? null,
    }));
    return [
      {
        name: t("p4.report.estimators.observed"),
        color: "text-color-chart-4",
        fillColor: "fill-chart-4",
        showPoints: true,
        data: observed,
      },
      {
        name: t("p4.report.estimators.cbpe"),
        color: "text-color-chart-2",
        fillColor: "fill-chart-2",
        data: cbpe,
      },
      {
        name: t("p4.report.estimators.atc"),
        color: "text-color-chart-3",
        fillColor: "fill-chart-3",
        strokeDasharray: "3 3",
        data: atc,
      },
    ];
  }, [report.windows, windowDetails, t]);

  return (
    <Stack
      as="section"
      gap="page"
      className="min-w-0 tabular-nums"
      data-testid="replay-report"
    >
      <Card>
        <CardHeader className="border-b border-border pb-4">
          <Title
            title={t("p4.report.title")}
            description={`${t(`p4.report.origin.${report.origin}`)} · ${date(report.generated_at)}`}
            action={
              <div className="flex flex-wrap gap-2">
                {(["json", "csv"] as const).map((format) => (
                  <Button
                    key={format}
                    variant="secondary"
                    loading={exporting}
                    disabled={exporting}
                    data-testid={`report-export-${format}`}
                    onClick={() => exportReport(format)}
                  >
                    {t(`p4.report.export.${format}`)}
                  </Button>
                ))}
              </div>
            }
          />
        </CardHeader>
        <CardContent className="flex flex-col gap-page">
          {(report.recovery.status === "not_enough_windows" ||
            report.recovery.status === "censored" ||
            report.missing.length > 0) && (
            <Callout
              variant="warning"
              title={t(`p4.report.recoveryStatus.${report.recovery.status}`)}
              description={
                <>
                  {details.recovery_note && (
                    <span className="block">{details.recovery_note}</span>
                  )}
                  {report.missing.length > 0 && (
                    <span className="block">
                      {t("p4.report.missingFields", {
                        fields: report.missing.join(", "),
                      })}
                    </span>
                  )}
                </>
              }
            />
          )}

          <div className="grid grid-cols-1 gap-section sm:grid-cols-2 lg:grid-cols-3">
            <InfoItem
              label={t("p4.report.scoreSource")}
              value={t(`p4.report.sources.${report.score_source}`)}
            />
            <InfoItem
              label={t("p4.report.labelSource")}
              value={t(`p4.report.sources.${report.label_source}`)}
            />
            <InfoItem
              label={t("p4.report.coverage")}
              value={
                samples
                  ? t("p4.report.coverageValue", {
                      labels: number(labels),
                      samples: number(samples),
                      coverage: percent(labels / samples),
                    })
                  : t("p4.report.unmeasured")
              }
            />
            <InfoItem
              label={t("p4.report.delay")}
              value={
                clock.mode === "fixed_delay"
                  ? t("p4.report.delayValue", {
                      min: number(clock.delay_windows_min),
                      max: number(clock.delay_windows_max),
                    })
                  : clock.mode === "dataset_column"
                    ? t("self.replayConsole.dataset_column")
                    : t("p4.report.noLabelArrivals")
              }
            />
            <InfoItem
              label={t("p4.report.recovery")}
              value={
                report.recovery.status === "measured" &&
                report.recovery.windows_to_recover !== null
                  ? t("p4.report.recovered", {
                      count: report.recovery.windows_to_recover,
                    })
                  : t(`p4.report.recoveryStatus.${report.recovery.status}`)
              }
            />
            <InfoItem
              label={t("p4.report.runtime")}
              value={number(report.cost.wall_seconds)}
              valueClassName="font-mono tabular-nums"
            />
            <InfoItem
              label={t("p4.report.predictCalls")}
              value={number(report.cost.predict_calls)}
              valueClassName="font-mono tabular-nums"
            />
            <InfoItem
              label={t("p4.report.batchDispatches")}
              value={
                details.batch_dispatches == null
                  ? t("p4.report.unmeasured")
                  : number(details.batch_dispatches)
              }
              valueClassName="font-mono tabular-nums"
            />
            <InfoItem
              label={t("p4.report.trainingJobs")}
              value={number(report.cost.training_jobs)}
              valueClassName="font-mono tabular-nums"
            />
            <InfoItem
              label={t("p4.report.vcpu")}
              value={number(report.cost.vcpu_seconds)}
              valueClassName="font-mono tabular-nums"
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="border-b border-border pb-4">
          <Title title={t("p4.report.pins")} />
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-section sm:grid-cols-2 lg:grid-cols-3">
            <InfoItem label={t("p4.report.pinPolicy")}>
              <ResourceId value={report.pins.policy_checksum} />
            </InfoItem>
            <InfoItem label={t("p4.report.pinScenario")}>
              <ResourceId value={report.pins.scenario_checksum} />
            </InfoItem>
            <InfoItem label={t("p4.report.pinDataset")}>
              <ResourceId value={report.pins.dataset_digest} />
            </InfoItem>
            <InfoItem label={t("p4.report.pinVersion")}>
              <ResourceId value={report.pins.version_id} />
            </InfoItem>
            <InfoItem
              label={t("p4.report.pinSeed")}
              value={number(report.pins.seed)}
              valueClassName="font-mono tabular-nums"
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="border-b border-border pb-4">
          <Title
            title={`${t("p4.report.labelCost")} · ${t("p4.report.labelsUsed", { count: details.label_units_used })}`}
          />
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-section sm:grid-cols-3">
            {(["verify", "train", "gate"] as const).map((pool) => (
              <InfoItem
                key={pool}
                label={t(`self.replayConsole.${pool}Labels`)}
                value={t("p4.report.used", {
                  used: number(report.ledger[pool].used),
                  quota: number(report.ledger[pool].quota),
                })}
                valueClassName="font-mono tabular-nums"
              />
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="border-b border-border pb-4">
          <Title title={t("p4.report.windowResults")} />
        </CardHeader>
        <CardContent className="flex flex-col gap-section">
          {report.windows.length >= 2 && (
          <Chart
            series={errorChartSeries}
            showLegend
            height={180}
            valueFormatter={(v) => percent(v)}
            timeFormatter={(ts) => `#${number(Math.round(ts))}`}
            emptyText={t("self.replayConsole.noWindows")}
          />
        )}
        <Table
          data={report.windows}
          getRowId={(row) => String(row.ordinal)}
          emptyMessage={t("self.replayConsole.noWindows")}
          pageSize={report.windows.length > 20 ? 20 : undefined}
          columns={[
            {
              header: t("self.replayConsole.windowNumber"),
              cell: ({ row: { original } }) => (
                <div className="min-w-35">
                  <p className="text-style-body-strong text-color-foreground">
                    {number(original.ordinal)}
                  </p>
                  <p className="text-style-caption text-color-muted-foreground">
                    {date(original.starts_at)} – {date(original.ends_at)}
                  </p>
                </div>
              ),
            },
            {
              header: t("p4.report.coverage"),
              accessorFn: (row) =>
                t("p4.report.coverageValue", {
                  labels: number(row.labels_observed),
                  samples: number(row.samples),
                  coverage: percent(
                    windowDetails.get(row.ordinal)?.label_coverage ??
                      row.labels_observed / row.samples,
                  ),
                }),
            },
            {
              header: t("p4.report.quality"),
              cell: ({
                row: {
                  original: { ordinal, quality },
                },
              }) => {
                const detail = windowDetails.get(ordinal);
                return (
                  <ul className="flex flex-col min-w-36 gap-tight">
                    <li>
                      {quality
                        ? `${t(`p4.report.estimators.${quality.estimator}`)} · ${t(`self.options.${quality.metric}`)} · ${percent(quality.value)} [${percent(quality.lower)}, ${percent(quality.upper)}]`
                        : t("p4.report.unmeasured")}
                    </li>
                    {detail?.cbpe_error != null && (
                      <li>
                        {t("p4.report.estimators.cbpe")} ·{" "}
                        {percent(detail.cbpe_error)}
                      </li>
                    )}
                    {detail?.atc_error != null && (
                      <li>
                        {t("p4.report.estimators.atc")} ·{" "}
                        {percent(detail.atc_error)}
                      </li>
                    )}
                  </ul>
                );
              },
            },
            {
              header: t("p4.report.meanDelay"),
              accessorFn: (row) => {
                const value = windowDetails.get(
                  row.ordinal,
                )?.mean_label_delay_seconds;
                return value == null
                  ? t("p4.report.unmeasured")
                  : number(value);
              },
            },
            {
              header: t("self.options.decision"),
              cell: ({ row: { original } }) => {
                const decisions = windowDetails.get(
                  original.ordinal,
                )?.decisions;
                return (
                  <ul className="flex flex-col min-w-40 gap-inline">
                    {(decisions?.length
                      ? decisions
                      : [{ action: original.decision, reason: original.reason }]
                    ).map(({ action, reason }, index) => (
                      <li className="flex flex-col gap-tight wrap-anywhere" key={index}>
                        <div>
                          <CtStatusBadge status={action as CtStatus} />
                        </div>
                        <span className="block text-style-caption text-color-muted-foreground">
                          {t(`reasons.${reason}`, { defaultValue: reason })}
                        </span>
                      </li>
                    ))}
                  </ul>
                );
              },
            },
          ]}
        />
        </CardContent>
      </Card>

      {details.candidates.length ? (
        details.candidates.map((run) => <Candidate key={run.id} run={run} />)
      ) : (
        <Card padding="md">
          <p className="text-style-body text-color-muted-foreground">
            {t("p4.noCandidate")}
          </p>
        </Card>
      )}
    </Stack>
  );
}

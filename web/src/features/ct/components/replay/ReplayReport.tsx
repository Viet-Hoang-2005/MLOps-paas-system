import { useMemo } from "react";
import {
  CtId,
  CtMetadata,
  CtStatusBadge,
} from "@/features/ct/components/CtContent";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import type { CtStatus } from "@/features/ct/status";
import { Chart } from "@/shared/components/data-display/Chart";
import { Table } from "@/shared/components/data-display/Table";
import { Callout } from "@/shared/components/feedback/Callout";
import { Stack } from "@/shared/components/layout/Stack";
import { Title } from "@/shared/components/layout/Title";
import { Button } from "@/shared/components/ui/Button";
import { Divider } from "@/shared/components/ui/Divider";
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
      gap="group"
      className="min-w-0 tabular-nums"
      data-testid="replay-report"
    >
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

      <CtMetadata
        fields={[
          [
            t("p4.report.scoreSource"),
            t(`p4.report.sources.${report.score_source}`),
          ],
          [
            t("p4.report.labelSource"),
            t(`p4.report.sources.${report.label_source}`),
          ],
          [
            t("p4.report.coverage"),
            samples
              ? t("p4.report.coverageValue", {
                  labels: number(labels),
                  samples: number(samples),
                  coverage: percent(labels / samples),
                })
              : t("p4.report.unmeasured"),
          ],
          [
            t("p4.report.delay"),
            clock.mode === "fixed_delay"
              ? t("p4.report.delayValue", {
                  min: number(clock.delay_windows_min),
                  max: number(clock.delay_windows_max),
                })
              : clock.mode === "dataset_column"
                ? t("self.replayConsole.dataset_column")
                : t("p4.report.noLabelArrivals"),
          ],
          [
            t("p4.report.recovery"),
            report.recovery.status === "measured" &&
            report.recovery.windows_to_recover !== null
              ? t("p4.report.recovered", {
                  count: report.recovery.windows_to_recover,
                })
              : t(`p4.report.recoveryStatus.${report.recovery.status}`),
          ],
          [t("p4.report.runtime"), number(report.cost.wall_seconds)],
          [t("p4.report.predictCalls"), number(report.cost.predict_calls)],
          [
            t("p4.report.batchDispatches"),
            details.batch_dispatches == null
              ? t("p4.report.unmeasured")
              : number(details.batch_dispatches),
          ],
          [t("p4.report.trainingJobs"), number(report.cost.training_jobs)],
          [t("p4.report.vcpu"), number(report.cost.vcpu_seconds)],
        ]}
      />

      <Divider />
      <div className="flex flex-col gap-group">
        <h4 className="text-style-heading text-color-foreground">
          {t("p4.report.pins")}
        </h4>
        <CtMetadata
          fields={[
            [
              t("p4.report.pinPolicy"),
              <CtId value={report.pins.policy_checksum} copyable />,
            ],
            [
              t("p4.report.pinScenario"),
              <CtId value={report.pins.scenario_checksum} copyable />,
            ],
            [
              t("p4.report.pinDataset"),
              <CtId value={report.pins.dataset_digest} copyable />,
            ],
            [
              t("p4.report.pinVersion"),
              <CtId value={report.pins.version_id} copyable />,
            ],
            [t("p4.report.pinSeed"), number(report.pins.seed)],
          ]}
        />
      </div>

      <Divider />
      <div className="flex flex-col gap-group">
        <h4 className="text-style-heading text-color-foreground">
          {t("p4.report.labelCost")} ·{" "}
          {t("p4.report.labelsUsed", { count: details.label_units_used })}
        </h4>
        <CtMetadata
          fields={(["verify", "train", "gate"] as const).map((pool) => [
            t(`self.replayConsole.${pool}Labels`),
            t("p4.report.used", {
              used: number(report.ledger[pool].used),
              quota: number(report.ledger[pool].quota),
            }),
          ])}
        />
      </div>

      <Divider />
      <div className="flex flex-col gap-section">
        <h4 className="text-style-heading text-color-foreground">
          {t("p4.report.windowResults")}
        </h4>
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
      </div>

      {details.candidates.length ? (
        details.candidates.map((run) => <Candidate key={run.id} run={run} />)
      ) : (
        <>
          <Divider />
          <p className="text-style-body text-color-muted-foreground">
            {t("p4.noCandidate")}
          </p>
        </>
      )}
    </Stack>
  );
}

import { CtId, CtMetadata } from "@/features/ct/components/CtContent";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { Callout } from "@/shared/components/feedback/Callout";
import { Table } from "@/shared/components/data-display/Table";
import { Button } from "@/shared/components/ui/Button";
import { Candidate } from "./Candidate";
import type { ReplayReportView } from "./types";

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
  const windowDetails = new Map(
    details.windows.map((row) => [row.ordinal, row]),
  );
  const samples = report.windows.reduce((total, row) => total + row.samples, 0);
  const labels = report.windows.reduce(
    (total, row) => total + row.labels_observed,
    0,
  );
  return (
    <section className="min-w-0 space-y-5" data-testid="replay-report">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-style-heading">{t("p4.report.title")}</h3>
          <p className="text-style-body text-color-muted-foreground">
            {t(`p4.report.origin.${report.origin}`)} ·{" "}
            {date(report.generated_at)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(["json", "csv"] as const).map((format) => (
            <Button
              key={format}
              variant="secondary"
              disabled={exporting}
              data-testid={`report-export-${format}`}
              onClick={() => exportReport(format)}
            >
              {t(`p4.report.export.${format}`)}
            </Button>
          ))}
        </div>
      </div>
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
          [t("p4.report.trainingJobs"), number(report.cost.training_jobs)],
          [t("p4.report.vcpu"), number(report.cost.vcpu_seconds)],
        ]}
      />
      <div className="space-y-3 border-t border-border pt-4">
        <h4 className="text-style-heading">{t("p4.report.pins")}</h4>
        <CtMetadata
          fields={[
            [t("p4.report.pinPolicy"), <CtId value={report.pins.policy_checksum} />],
            [t("p4.report.pinScenario"), <CtId value={report.pins.scenario_checksum} />],
            [t("p4.report.pinDataset"), <CtId value={report.pins.dataset_digest} />],
            [t("p4.report.pinVersion"), <CtId value={report.pins.version_id} />],
            [t("p4.report.pinSeed"), number(report.pins.seed)],
          ]}
        />
      </div>
      <div className="space-y-3 border-t border-border pt-4">
        <h4 className="text-style-heading">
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
      <div className="space-y-3">
        <h4 className="text-style-heading">{t("p4.report.windowResults")}</h4>
        <Table
          data={report.windows}
          getRowId={(row) => String(row.ordinal)}
          emptyMessage={t("self.replayConsole.noWindows")}
          columns={[
            {
              header: t("self.replayConsole.windowNumber"),
              cell: ({ row: { original } }) => (
                <div className="min-w-35">
                  <p className="text-style-body-strong">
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
                  <ul className="min-w-36 space-y-1">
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
                  <ul className="min-w-40 space-y-2">
                    {(decisions?.length
                      ? decisions
                      : [{ action: original.decision, reason: original.reason }]
                    ).map(({ action, reason }, index) => (
                      <li className="wrap-anywhere" key={index}>
                        <span className="block text-style-body-strong">
                          {t(`p4.report.decisions.${action}`, {
                            defaultValue: t(`status.${action}`, {
                              defaultValue: action,
                            }),
                          })}
                        </span>
                        {t(`reasons.${reason}`, { defaultValue: reason })}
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
        <p className="border-t border-border pt-4 text-style-body text-color-muted-foreground">
          {t("p4.noCandidate")}
        </p>
      )}
    </section>
  );
}

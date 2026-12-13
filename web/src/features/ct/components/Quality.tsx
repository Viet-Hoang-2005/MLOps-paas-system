import type { ColumnDef } from "@tanstack/react-table";
import { Fragment, useState } from "react";
import { Link } from "react-router-dom";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { useQualityHistory } from "@/features/ct/hooks/useCtQueries";
import type { QualityPoint, WindowDecision } from "@/features/ct/types";
import { Table } from "@/shared/components/data-display/Table";
import { Pagination } from "@/shared/components/data-display/Pagination";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Card, CardContent } from "@/shared/components/ui/Card";
import { CtContent, CtDetailLink, CtMetadata, CtStatusBadge } from "./CtContent";

export interface QualityTimelineProps {
  projectId: string;
  episodeKey?: string;
}

const series = [
  ["reference_error", "text-color-chart-1", "8 4"],
  ["cbpe_error", "text-color-chart-2", ""],
  ["atc_error", "text-color-chart-3", "2 3"],
  ["observed_error", "text-color-chart-4", ""],
] as const;

function detail(point: QualityPoint, tab = "windows", id = point.id) {
  const params = new URLSearchParams({ episode_key: point.episode_key });
  if (tab !== "windows") params.set("tab", tab);
  params.set("id", id);
  params.set("from", "overview");
  return `?${params}`;
}

function Events({
  point,
  compact = false,
}: {
  point: QualityPoint;
  compact?: boolean;
}) {
  const { t, date } = useCtFormatters();
  return (
    <div className="space-y-1">
      {point.has_drift && (
        <div>
          <CtDetailLink to={detail(point)}>{t("evidence.drift")}</CtDetailLink>
        </div>
      )}
      {point.events.map((event) => {
        const label = event.kind === "label_request";
        const name = label
          ? t(`purpose.${event.purpose}`)
          : t(`quality.${event.kind}`);
        const to = label
          ? detail(point, "labels", event.request_id)
          : detail(point, "runs", event.run_id);
        return (
          <div key={event.kind + to}>
            <CtDetailLink to={to}>
              <span title={date(event.at)}>
                {label ? `${t("labels.request")} · ${name}` : name}
              </span>
              {!label && event.status && ` · ${t(`status.${event.status}`)}`}
              {!compact && (
                <time
                  dateTime={event.at}
                  className="block whitespace-nowrap text-style-caption text-color-muted-foreground"
                >
                  {date(event.at)}
                </time>
              )}
            </CtDetailLink>
          </div>
        );
      })}
    </div>
  );
}

function sameSegment(a: QualityPoint | undefined, b: QualityPoint) {
  return (
    a?.policy_version === b.policy_version && a.champion_id === b.champion_id
  );
}

function Plot({ points }: { points: QualityPoint[] }) {
  const { t, number, percent } = useCtFormatters();
  const max = Math.max(
    0.1,
    ...points.flatMap((point) => series.map(([key]) => point[key] ?? 0)),
  );
  const ceiling = Math.ceil(max * 10) / 10;
  const x = (index: number) => `${(100 * (index + 0.5)) / points.length}%`;
  const y = (value: number) => `${100 * (1 - value / ceiling)}%`;
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-style-body">
        <span className="text-color-muted-foreground">{t("quality.rate")}</span>
        {series.map(([key, color, dash]) => (
          <span className="inline-flex items-center gap-2" key={key}>
            <svg aria-hidden="true" width="28" height="12" className={color}>
              <line
                x1="0"
                x2="28"
                y1="6"
                y2="6"
                stroke="currentColor"
                strokeWidth="2"
                strokeDasharray={dash}
              />
              {key === "observed_error" && (
                <circle cx="14" cy="6" r="4" fill="currentColor" />
              )}
            </svg>
            {t(`quality.${key}`)}
          </span>
        ))}
      </div>
      <div className="flex gap-2 text-style-caption">
        <div
          aria-hidden="true"
          className="mt-4 flex h-48 flex-col justify-between text-right text-color-muted-foreground"
        >
          {[4, 3, 2, 1, 0].map((i) => (
            <span key={i} className="relative -top-2 h-0">
              {percent((ceiling * i) / 4)}
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1 overflow-x-auto py-4">
          <div style={{ minWidth: points.length * 96 }}>
            <div className="relative h-48">
              <svg aria-hidden="true" className="size-full overflow-visible">
                {[0, 25, 50, 75, 100].map((tick) => (
                  <line
                    key={tick}
                    x2="100%"
                    y1={tick + "%"}
                    y2={tick + "%"}
                    className="stroke-border"
                  />
                ))}
                {series.map(([key, color, dash]) => (
                  <g
                    key={key}
                    data-series={key}
                    className={color}
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    {points.map((point, i) => {
                      const value = point[key];
                      if (value == null) return null;
                      const previous = points[i - 1];
                      const prior = previous?.[key];
                      return (
                        <Fragment key={point.id}>
                          {prior != null && sameSegment(previous, point) && (
                            <line
                              x1={x(i - 1)}
                              x2={x(i)}
                              y1={y(prior)}
                              y2={y(value)}
                              strokeDasharray={dash}
                            />
                          )}
                          <circle
                            cx={x(i)}
                            cy={y(value)}
                            r={key === "observed_error" ? 4 : 2.5}
                            className={
                              key === "observed_error"
                                ? "fill-current"
                                : "fill-surface"
                            }
                          />
                        </Fragment>
                      );
                    })}
                  </g>
                ))}
              </svg>
              <div className="absolute inset-0 flex">
                {points.map((point, i) => (
                  <Link
                    key={point.id}
                    to={detail(point)}
                    tabIndex={-1}
                    aria-hidden="true"
                    title={[
                      t("windows.withPolicy", {
                        number: number(point.ordinal),
                        policy: number(point.policy_version),
                      }),
                      ...series.map(
                        ([key]) =>
                          `${t(`quality.${key}`)} · ${percent(point[key])}`,
                      ),
                    ].join("\n")}
                    className={`flex-1 hover:bg-muted/40 ${i && !sameSegment(points[i - 1], point) ? "border-l border-dashed border-foreground" : ""}`}
                  />
                ))}
              </div>
            </div>
            <div className="mt-3 flex text-center">
              {points.map((point) => (
                <div
                  key={point.id}
                  className="min-w-0 flex-1 space-y-1 px-1 wrap-anywhere"
                >
                  <CtDetailLink to={detail(point)}>
                    {t("windows.ordinal")} {number(point.ordinal)}
                  </CtDetailLink>
                  <div>
                    {t("quality.policy", {
                      version: number(point.policy_version),
                    })}
                  </div>
                  <div className="text-color-muted-foreground">
                    {t("quality.labels")} · {number(point.labels_observed)}
                  </div>
                  <Events point={point} compact />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

function QualityPage({ projectId, episodeKey }: QualityTimelineProps) {
  const { t, number, percent } = useCtFormatters();
  const [page, setPage] = useState(1);
  const query = useQualityHistory(projectId, page, episodeKey);
  const columns: ColumnDef<QualityPoint>[] = [
    {
      id: "window",
      header: t("windows.ordinal"),
      cell: ({ row: { original: p } }) => (
        <div className="whitespace-nowrap">
          <CtDetailLink to={detail(p)}>
            {t("windows.withPolicy", {
              number: number(p.ordinal),
              policy: number(p.policy_version),
            })}
          </CtDetailLink>
          <div className="text-style-caption text-color-muted-foreground">
            {t("fields.champion")}{" "}
            <code title={p.champion_id}>{p.champion_id.slice(0, 8)}</code>
          </div>
        </div>
      ),
    },
    ...series.map(([key]): ColumnDef<QualityPoint> => ({
      id: key,
      header: t(`quality.${key}`),
      cell: ({ row }) => percent(row.original[key]),
    })),
    {
      id: "labels",
      header: t("quality.labels"),
      cell: ({ row }) => number(row.original.labels_observed),
    },
    {
      id: "drift",
      header: t("windows.driftScore"),
      cell: ({ row }) => number(row.original.drift_score),
    },
    {
      id: "events",
      header: t("quality.events"),
      cell: ({ row }) => <Events point={row.original} />,
    },
  ];
  return (
    <CtContent query={query} onMissingPage={() => setPage(1)}>
      {(data) =>
        data.results.length ? (
          <>
            <Plot points={data.results} />
            <Table
              columns={columns}
              data={data.results}
              getRowId={(p) => p.id}
            />
            {(page > 1 || data.next) && (
              <Pagination
                page={page}
                canNext={!!data.next}
                onPageChange={setPage}
              />
            )}
          </>
        ) : (
          <Placeholder
            title={t("windows.emptyTitle")}
            description={t("windows.emptyDescription")}
          />
        )
      }
    </CtContent>
  );
}

export function QualityTimeline(props: QualityTimelineProps) {
  const { t } = useCtFormatters();
  return (
    <Card>
      <CardContent className="min-w-0 space-y-4">
        <h2 className="text-style-heading">{t("quality.title")}</h2>
        <QualityPage
          key={JSON.stringify([props.projectId, props.episodeKey])}
          {...props}
        />
      </CardContent>
    </Card>
  );
}

export interface DecisionEvidenceProps {
  decisions: WindowDecision[];
}

export function DecisionEvidence({ decisions }: DecisionEvidenceProps) {
  const { t, number, date, percent } = useCtFormatters();
  const confirmed = decisions.find((d) => d.reason === "confirmed_harm");

  function explanation(reason: string) {
    // i18next treats the API's round suffixes as plural categories.
    if (reason === "round_one") return t("reasons.firstRound");
    if (reason === "round_two") return t("reasons.secondRound");
    return t(`reasons.${reason}`, { defaultValue: reason });
  }

  return (
    <Card>
      <CardContent className="space-y-3">
        <h2 className="text-style-heading">{t("windows.decisions")}</h2>
        {!decisions.length && <p>{t("windows.noDecisions")}</p>}
        <ol className="divide-y divide-border">
          {decisions.map(
            ({ id, action, reason, labels, decided_at, evidence }) => (
              <li key={id} className="space-y-2 py-4 last:pb-0">
                <div className="flex flex-wrap items-center gap-2">
                  <CtStatusBadge status={action} />
                  <span className="text-style-body-strong">
                    {explanation(reason)}
                  </span>
                  <time
                    dateTime={decided_at}
                    className="text-style-caption text-color-muted-foreground sm:ml-auto"
                  >
                    {date(decided_at)}
                  </time>
                </div>
                <div className="flex flex-wrap gap-x-5 gap-y-1 text-style-body text-color-muted-foreground">
                  {(["verify", "train", "gate"] as const).map((pool) => (
                    <span key={pool}>
                      {t(`purpose.${pool}`)}{" "}
                      <strong className="text-color-foreground">
                        {number(labels[pool])}
                      </strong>
                    </span>
                  ))}
                </div>
                {evidence?.recorded ? (
                  <details open={id === (confirmed ?? decisions.at(-1))?.id}>
                    <summary className="w-fit cursor-pointer rounded-compact text-style-control text-color-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                      {evidence.round
                        ? t("evidence.title", { round: number(evidence.round) })
                        : t("evidence.initial")}
                    </summary>
                    <div className="mt-3 rounded-surface bg-muted p-4">
                      <CtMetadata
                        fields={[
                          [
                            t("evidence.triggers"),
                            evidence.triggers
                              .map((trigger) => t(`evidence.${trigger}`))
                              .join(" · ") || "—",
                          ],
                          [t("evidence.sample"), number(evidence.sample_count)],
                          [
                            t("evidence.positive"),
                            number(evidence.positive_labels),
                          ],
                          [
                            t("quality.observed_error"),
                            percent(evidence.observed_error),
                          ],
                          [
                            t("evidence.interval"),
                            evidence.interval?.map(percent).join(" … ") ?? "—",
                          ],
                          [t("evidence.delta"), percent(evidence.delta_harm)],
                          [
                            t("evidence.minimum"),
                            number(evidence.min_positive_labels),
                          ],
                          [
                            t("evidence.disagreement"),
                            percent(evidence.disagreement),
                          ],
                          [t("evidence.tau"), percent(evidence.tau_disagree)],
                        ]}
                      />
                    </div>
                  </details>
                ) : (
                  <p className="text-style-caption text-color-muted-foreground">
                    {t("evidence.missing")}
                  </p>
                )}
              </li>
            ),
          )}
        </ol>
      </CardContent>
    </Card>
  );
}

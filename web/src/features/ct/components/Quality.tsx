import type { ColumnDef } from "@tanstack/react-table";
import { useMemo, useState } from "react";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { useQualityHistory } from "@/features/ct/hooks/useCtQueries";
import type { QualityPoint, WindowDecision } from "@/features/ct/types";
import { Chart } from "@/shared/components/data-display/Chart";
import { InfoItem } from "@/shared/components/data-display/InfoItem";
import { Pagination } from "@/shared/components/data-display/Pagination";
import { Table } from "@/shared/components/data-display/Table";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Title } from "@/shared/components/layout/Title";
import { Card, CardContent, CardHeader } from "@/shared/components/ui/Card";
import { CollapsibleSection } from "@/shared/components/ui/CollapsibleSection";
import {
  CtContent,
  CtDetailLink,
  CtStatusBadge,
} from "./CtContent";

export interface QualityTimelineProps {
  projectId: string;
  episodeKey?: string;
}

const seriesConfig = [
  ["reference_error", "text-color-chart-1", "fill-chart-1", "8 4", false],
  ["cbpe_error", "text-color-chart-2", "fill-chart-2", "", false],
  ["atc_error", "text-color-chart-3", "fill-chart-3", "2 3", false],
  ["observed_error", "text-color-chart-4", "fill-chart-4", "", true],
] as const;

function detail(point: QualityPoint, tab = "windows", id = point.id) {
  const params = new URLSearchParams({ episode_key: point.episode_key });
  if (tab !== "windows") params.set("tab", tab);
  params.set("id", id);
  params.set("from", "overview");
  return `?${params}`;
}

function sameSegment(a: QualityPoint | undefined, b: QualityPoint) {
  return (
    a?.policy_version === b.policy_version && a.champion_id === b.champion_id
  );
}

function QualityChart({ points }: { points: QualityPoint[] }) {
  const { t, number, percent } = useCtFormatters();

  const chartSeries = useMemo(
    () =>
      seriesConfig.map(([key, color, fillColor, strokeDasharray, showPoints]) => ({
        name: t(`quality.${key}`),
        color,
        fillColor,
        strokeDasharray: strokeDasharray || undefined,
        showPoints,
        data: points.map((point, index) => ({
          timestamp: index + 1,
          value: point[key],
        })),
      })),
    [points, t],
  );

  const markers = useMemo(
    () =>
      points
        .map((point, index) =>
          index > 0 && !sameSegment(points[index - 1], point)
            ? {
                timestamp: index + 1,
                label: t("quality.policy", {
                  version: number(point.policy_version),
                }),
              }
            : null,
        )
        .filter((item): item is { timestamp: number; label: string } => item !== null),
    [points, t, number],
  );

  return (
    <Chart
      series={chartSeries}
      markers={markers}
      markerLegendLabel={t("ui.policyChangeMarker")}
      showLegend
      height={200}
      valueFormatter={(v) => percent(v)}
      timeFormatter={(ts) => {
        const point = points[Math.round(ts) - 1];
        if (!point) return `#${number(Math.round(ts))}`;
        return t("windows.withPolicy", {
          number: number(point.ordinal),
          policy: number(point.policy_version),
        });
      }}
      emptyText={t("windows.emptyTitle")}
    />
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
          <CtDetailLink
            to={detail(p)}
            id={`${t("fields.champion")} ${p.champion_id.slice(0, 8)}`}
          >
            {t("windows.withPolicy", {
              number: number(p.ordinal),
              policy: number(p.policy_version),
            })}
          </CtDetailLink>
        </div>
      ),
    },
    ...seriesConfig.map(
      ([key]): ColumnDef<QualityPoint> => ({
        id: key,
        header: t(`quality.${key}`),
        cell: ({ row }) => percent(row.original[key]),
      }),
    ),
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
  ];
  return (
    <CtContent query={query} onMissingPage={() => setPage(1)}>
      {(data) =>
        data.results.length ? (
          <>
            <QualityChart points={data.results} />
            <Table
              columns={columns}
              data={data.results}
              getRowId={(p) => p.id}
              stickyFirstColumn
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
      <CardHeader className="border-b border-border pb-4">
        <Title
          title={t("quality.title")}
          description={t("quality.description")}
        />
      </CardHeader>
      <CardContent className="flex flex-col min-w-0 gap-section">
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
      <CardHeader className="border-b border-border pb-4">
        <Title title={t("windows.decisions")} />
      </CardHeader>
      <CardContent className="flex flex-col gap-group">
        {!decisions.length && (
          <Placeholder compact title={t("windows.noDecisions")} />
        )}
        <ol className="divide-y divide-border">
          {decisions.map(
            ({ id, action, reason, labels, decided_at, evidence }) => (
              <li key={id} className="flex flex-col gap-y-group py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-style-heading text-color-foreground">
                    {explanation(reason)}
                  </span>
                  <CtStatusBadge status={action} />
                  <time
                    dateTime={decided_at}
                    className="text-style-body text-color-muted-foreground sm:ml-auto"
                  >
                    {date(decided_at)}
                  </time>
                </div>
                <div className="flex flex-wrap gap-x-5 gap-y-1 text-style-body text-color-muted-foreground">
                  {(["verify", "train", "gate"] as const).map((pool) => (
                    <span key={pool}>
                      {t(`purpose.${pool}`)}{" "}
                      <span className="text-style-body-strong text-color-foreground">
                        {number(labels[pool])}
                      </span>
                    </span>
                  ))}
                </div>
                {evidence?.recorded ? (
                  <CollapsibleSection
                    defaultOpen={id === (confirmed ?? decisions.at(-1))?.id}
                    title={
                      evidence.round
                        ? t("evidence.title", { round: number(evidence.round) })
                        : t("evidence.initial")
                    }
                    contentClassName="bg-muted"
                  >
                    <div className="grid grid-cols-1 gap-section sm:grid-cols-2 lg:grid-cols-3">
                      <InfoItem
                        label={t("evidence.triggers")}
                        value={
                          evidence.triggers
                            .map((trigger) => t(`evidence.${trigger}`))
                            .join(" · ") || "—"
                        }
                      />
                      <InfoItem
                        label={t("evidence.sample")}
                        value={number(evidence.sample_count)}
                        valueClassName="font-mono tabular-nums"
                      />
                      <InfoItem
                        label={t("evidence.positive")}
                        value={number(evidence.positive_labels)}
                        valueClassName="font-mono tabular-nums"
                      />
                      <InfoItem
                        label={t("quality.observed_error")}
                        value={percent(evidence.observed_error)}
                        valueClassName="font-mono tabular-nums"
                      />
                      <InfoItem
                        label={t("evidence.interval")}
                        value={
                          evidence.interval?.map(percent).join(" … ") ?? "—"
                        }
                        valueClassName="font-mono tabular-nums"
                      />
                      <InfoItem
                        label={t("evidence.delta")}
                        value={percent(evidence.delta_harm)}
                        valueClassName="font-mono tabular-nums"
                      />
                      <InfoItem
                        label={t("evidence.minimum")}
                        value={number(evidence.min_positive_labels)}
                        valueClassName="font-mono tabular-nums"
                      />
                      <InfoItem
                        label={t("evidence.disagreement")}
                        value={percent(evidence.disagreement)}
                        valueClassName="font-mono tabular-nums"
                      />
                      <InfoItem
                        label={t("evidence.tau")}
                        value={percent(evidence.tau_disagree)}
                        valueClassName="font-mono tabular-nums"
                      />
                    </div>
                  </CollapsibleSection>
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

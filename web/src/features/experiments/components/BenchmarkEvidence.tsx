import { useTranslation } from "react-i18next";
import { Table } from "@/shared/components/data-display/Table";
import { Callout } from "@/shared/components/feedback/Callout";
import { Badge } from "@/shared/components/ui/Badge";
import { Card } from "@/shared/components/ui/Card";
import { CollapsibleSection } from "@/shared/components/ui/CollapsibleSection";
import { Divider } from "@/shared/components/ui/Divider";
import { formatNumber } from "@/shared/i18n/formatters";
import {
  measured,
  numberText,
  policyName,
} from "@/features/experiments/metrics";
import type { Ablation, Cell, GateRate } from "@/features/experiments/types";
import { CellLink } from "./CellLink";

function Source({ source }: { source: string }) {
  const { t } = useTranslation("experiments");
  return (
    <Badge variant={source === "simulated" ? "warning" : "info"}>
      {t("source." + source)}
    </Badge>
  );
}

export function CandidateDetail({ cell }: { cell: Cell }) {
  const { t, i18n } = useTranslation("experiments");
  const candidate = measured(cell);
  if (!candidate) return <p>{t("recovery")}</p>;
  const { steps, recovery, delta, metric, reason, verdict, source } = candidate;
  const format = (n: number | null) =>
    numberText(n, i18n.language, t("unmeasured"));
  return (
    <div className="flex flex-col min-w-0 gap-group">
      <div className="flex flex-wrap items-center gap-2">
        <Source source={source} />
        <Badge variant={verdict === "pass" ? "success" : "warning"}>
          {t("evidence." + verdict)}
        </Badge>
        <span className="text-style-body-strong">
          {t("evidence." + metric)} · Δ{" "}
          {numberText(delta, i18n.language, t("unmeasured"), true)}
        </span>
        <span>{t("evidence." + reason)}</span>
      </div>
      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(["trigger", "train", "verdict", "promote"] as const).map((key) => (
          <li key={key} className="border-l-2 border-border pl-3">
            <div className="text-style-caption text-color-muted-foreground">
              {t("evidence." + key)}
            </div>
            <span className="text-style-heading">
              {steps[key] === null
                ? "—"
                : t("evidence.window", { n: steps[key] })}
            </span>
          </li>
        ))}
      </ol>
      <p className="text-style-body-strong">{t("evidence.counts", recovery)}</p>
      {recovery.segments.map((s) => (
        <div key={s.onset} className="flex flex-col gap-tight pt-2">
          <Divider className="mb-2" />
          <p className="flex flex-wrap items-center gap-2 text-style-body text-color-foreground">
            <Badge variant={s.recovery === null ? "neutral" : "success"}>
              {t("evidence." + s.status)}
            </Badge>
            {t("evidence.onset")} {t("evidence.window", { n: s.onset })} ·{" "}
            {t("evidence.recovery")}{" "}
            {s.recovery === null
              ? "—"
              : t("evidence.window", { n: s.recovery })}
          </p>
          <p className="flex flex-wrap gap-x-5 gap-y-1 text-style-body">
            <span>
              {t("evidence.elapsed")} {format(s.windows)}
            </span>
            <span>
              {t("evidence.replayTime")} {format(s.replay_seconds)}
            </span>
            <span>
              {t("evidence.wallTime")} {format(s.wall_seconds)}
            </span>
          </p>
        </div>
      ))}
      <p className="text-style-caption text-color-muted-foreground">
        {t("evidence.evaluator")} {format(cell.evaluation_wall_seconds)} ·{" "}
        {candidate.measured_at}
      </p>
    </div>
  );
}

export function Updates({
  cells,
  rates,
}: {
  cells: Cell[];
  rates: GateRate[];
}) {
  const { t, i18n } = useTranslation("experiments");
  const scored = cells.filter(measured);
  const absent = cells.filter((c) => !measured(c));
  return (
    <>
      {rates
        .filter((r) => scored.some((c) => c.source === r.source))
        .map(({ source, total, failed, rejection_rate }) => (
          <p key={source} className="flex flex-wrap items-center gap-2">
            <Source source={source} />
            {t("evidence.rate", {
              failed,
              total,
              rate: formatNumber(rejection_rate, i18n.language, {
                style: "percent",
                maximumFractionDigits: 2,
              }),
            })}{" "}
            · {t("evidence.direction")}
          </p>
        ))}
      {scored.map((cell) => (
        <Card key={cell.cell_id} as="article" padding="sm" className="flex flex-col gap-group">
          <h3 className="text-style-heading text-color-foreground">
            <CellLink cell={cell}>
              {policyName(cell.policy, cell.ablation) +
                " · " +
                cell.scenario +
                " / " +
                cell.variant +
                " · " +
                t("seed") +
                " " +
                cell.seed}
            </CellLink>
          </h3>
          <CandidateDetail cell={cell} />
        </Card>
      ))}
      {absent.length > 0 && (
        <CollapsibleSection
          title={`${t("recovery")} (${absent.length})`}
          defaultOpen={!scored.length}
        >
          <Table
            data={absent}
            pageSize={10}
            columns={[
              {
                header: t("scenario"),
                cell: ({ row }) => row.original.episode,
              },
              {
                header: t("policy"),
                cell: ({ row }) => <CellLink cell={row.original} />,
              },
              {
                header: t("evidence.source"),
                cell: ({ row }) => (
                  <Source source={row.original.source ?? row.original.scope} />
                ),
              },
            ]}
          />
        </CollapsibleSection>
      )}
    </>
  );
}

export function GroupTable({ cells }: { cells: Cell[] }) {
  const { t, i18n } = useTranslation("experiments");
  const data = cells.flatMap((c) =>
    (c.subgroups ?? []).map((row) => ({ ...row, cell: c })),
  );
  const format = (n: number | null) =>
    numberText(n, i18n.language, t("unmeasured"));
  return (
    <>
      {data.some((row) => row.small_n_threshold === null) && (
        <Callout role="status" variant="info" description={t("evidence.noCutoff")} />
      )}
      <Table
        data={data}
        pageSize={15}
        emptyMessage={t("evidence.noGroups")}
        columns={[
          {
            header: t("scenario"),
            cell: ({ row: { original: r } }) => (
              <>
                <CellLink cell={r.cell}>
                  {r.cell.scenario +
                    " / " +
                    r.cell.variant +
                    " · " +
                    r.cell.seed +
                    " · " +
                    r.cell.policy}
                </CellLink>
                <div>
                  <Source source={r.source} />
                </div>
              </>
            ),
          },
          {
            header: t("evidence.group"),
            cell: ({ row: { original: r } }) => (
              <>
                {t("evidence." + r.attribute)} · {r.group || "—"}
              </>
            ),
          },
          { header: t("evidence.size"), accessorKey: "n" },
          {
            header: t("metric"),
            cell: ({ row }) => t("evidence." + row.original.metric),
          },
          {
            header: t("evidence.champion"),
            cell: ({ row }) => format(row.original.champion),
          },
          {
            header: t("evidence.candidate"),
            cell: ({ row }) => format(row.original.candidate),
          },
          {
            header: t("evidence.status"),
            cell: ({ row: { original: r } }) => (
              <>
                <div>{t("evidence." + r.status)}</div>
                {r.small_n_threshold !== null &&
                  r.threshold_source &&
                  r.n < r.small_n_threshold && (
                    <Badge variant="warning">
                      {t("evidence.small", {
                        n: r.small_n_threshold,
                        source: r.threshold_source,
                      })}
                    </Badge>
                  )}
              </>
            ),
          },
        ]}
      />
    </>
  );
}

export function AblationTable({ rows }: { rows: Ablation[] }) {
  const { t, i18n } = useTranslation("experiments");
  return (
    <Table
      data={rows}
      pageSize={12}
      emptyMessage={t("noPairs")}
      columns={[
        {
          header: t("scenario"),
          cell: ({ row: { original: r } }) => (
            <>
              {r.scenario} / {r.variant}
              <div>
                <Source source={r.source} />
              </div>
            </>
          ),
        },
        {
          header: t("evidence.change"),
          cell: ({ row }) => t("evidence." + row.original.ablation),
        },
        {
          header: t("evidence.pairs"),
          cell: ({ row: { original: r } }) =>
            r.paired_seeds.length
              ? r.paired_seeds.join(", ") + " · " + t("evidence." + r.status)
              : t("noPairs"),
        },
        ...(["full", "ablated", "difference"] as const).map((key) => ({
          header: t("evidence." + key),
          accessorFn: (r: Ablation) =>
            numberText(
              r.paired_seeds.length ? r[key] : null,
              i18n.language,
              "—",
              key === "difference",
            ),
          enableSorting: false,
        })),
      ]}
    />
  );
}

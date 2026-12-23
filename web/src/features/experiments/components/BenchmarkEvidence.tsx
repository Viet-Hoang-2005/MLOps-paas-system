import { useTranslation } from "react-i18next";
import { Table } from "@/shared/components/data-display/Table";
import { Callout } from "@/shared/components/feedback/Callout";
import { Stack } from "@/shared/components/layout/Stack";
import { Badge } from "@/shared/components/ui/Badge";
import { CollapsibleSection } from "@/shared/components/ui/CollapsibleSection";
import { measured, numberText, policyName } from "@/features/experiments/metrics";
import type { Ablation, Cell } from "@/features/experiments/types";
import { CellLink } from "./CellLink";

export function EvidenceSource({ source }: { source: string }) {
  const { t } = useTranslation("experiments");
  return (
    <Badge variant={source === "simulated" ? "warning" : "info"}>
      {t("source." + source)}
    </Badge>
  );
}

const Source = EvidenceSource;

export function Updates({ cells }: { cells: Cell[] }) {
  const { t, i18n } = useTranslation("experiments");
  const scored = cells.filter(measured);
  const absent = cells.filter((c) => !measured(c));
  const format = (n: number | null) =>
    numberText(n, i18n.language, t("unmeasured"));
  const fmtWin = (w: number | null) =>
    w === null ? "—" : t("evidence.window", { n: w });

  const intervals = scored.flatMap((cell) => {
    const candidate = measured(cell)!;
    return candidate.recovery.segments.map((segment) => ({
      id: `${cell.cell_id}-${segment.onset}`,
      cell,
      segment,
    }));
  });

  return (
    <Stack gap="group">
      {scored.length > 0 && (
        <Table
          data={scored}
          getRowId={(row) => row.cell_id}
          pageSize={10}
          columns={[
            {
              id: "scenario",
              header: t("scenario"),
              accessorFn: (c) =>
                `${policyName(c.policy, c.ablation)} · ${c.scenario} / ${c.variant} · ${t("seed")} ${c.seed}`,
              cell: ({ row: { original: cell } }) => (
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
              ),
            },
            {
              id: "source",
              header: t("evidence.source"),
              enableSorting: false,
              cell: ({ row: { original: cell } }) => (
                <Source source={measured(cell)!.source} />
              ),
            },
            {
              id: "verdict",
              header: t("evidence.verdict"),
              enableSorting: false,
              cell: ({ row: { original: cell } }) => {
                const { verdict } = measured(cell)!;
                return (
                  <Badge variant={verdict === "pass" ? "success" : "warning"}>
                    {t("evidence." + verdict)}
                  </Badge>
                );
              },
            },
            {
              id: "delta",
              header: t("evidence.primaryDelta"),
              enableSorting: false,
              cell: ({ row: { original: cell } }) => {
                const { metric, delta, reason } = measured(cell)!;
                return (
                  <div className="flex flex-col gap-tight">
                    <span className="font-mono text-style-body-strong whitespace-nowrap">
                      {t("evidence." + metric)} · Δ{" "}
                      {numberText(delta, i18n.language, t("unmeasured"), true)}
                    </span>
                    <span className="text-style-caption text-color-muted-foreground">
                      {t("evidence." + reason)}
                    </span>
                  </div>
                );
              },
            },
            {
              id: "steps",
              header: t("evidence.timelineCol"),
              enableSorting: false,
              cell: ({ row: { original: cell } }) => {
                const { steps } = measured(cell)!;
                return (
                  <span className="font-mono whitespace-nowrap">
                    {(["trigger", "train", "verdict", "promote"] as const)
                      .map((key) => fmtWin(steps[key]))
                      .join(" → ")}
                  </span>
                );
              },
            },
            {
              id: "recovery",
              header: t("evidence.recovery"),
              enableSorting: false,
              cell: ({ row: { original: cell } }) => (
                <span className="whitespace-nowrap">
                  {t("evidence.counts", measured(cell)!.recovery)}
                </span>
              ),
            },
            {
              id: "evaluator",
              header: t("evidence.evaluator"),
              accessorFn: (c) => c.evaluation_wall_seconds ?? -1,
              cell: ({ row: { original: cell } }) => (
                <span className="font-mono whitespace-nowrap">
                  {format(cell.evaluation_wall_seconds)}
                </span>
              ),
            },
          ]}
        />
      )}

      {intervals.length > 0 && (
        <Table
          data={intervals}
            getRowId={(row) => row.id}
            pageSize={10}
            columns={[
              {
                id: "scenario",
                header: t("scenario"),
                accessorFn: (r) =>
                  `${policyName(r.cell.policy, r.cell.ablation)} · ${r.cell.scenario} / ${r.cell.variant} · ${t("seed")} ${r.cell.seed}`,
                cell: ({ row: { original: r } }) => (
                  <CellLink cell={r.cell}>
                    {policyName(r.cell.policy, r.cell.ablation) +
                      " · " +
                      r.cell.scenario +
                      " / " +
                      r.cell.variant +
                      " · " +
                      t("seed") +
                      " " +
                      r.cell.seed}
                  </CellLink>
                ),
              },
              {
                id: "status",
                header: t("evidence.status"),
                enableSorting: false,
                cell: ({ row: { original: r } }) => (
                  <Badge
                    variant={
                      r.segment.recovery === null ? "neutral" : "success"
                    }
                  >
                    {t("evidence." + r.segment.status)}
                  </Badge>
                ),
              },
              {
                id: "onset_recovery",
                header: t("evidence.onsetRecovery"),
                enableSorting: false,
                cell: ({ row: { original: r } }) => (
                  <span className="font-mono whitespace-nowrap">
                    {fmtWin(r.segment.onset)} → {fmtWin(r.segment.recovery)}
                  </span>
                ),
              },
              {
                id: "elapsed",
                header: t("evidence.elapsed"),
                accessorFn: (r) => r.segment.windows ?? -1,
                cell: ({ row: { original: r } }) => (
                  <span className="font-mono whitespace-nowrap">
                    {format(r.segment.windows)}
                  </span>
                ),
              },
              {
                id: "replay_seconds",
                header: t("evidence.replayTime"),
                accessorFn: (r) => r.segment.replay_seconds ?? -1,
                cell: ({ row: { original: r } }) => (
                  <span className="font-mono whitespace-nowrap">
                    {format(r.segment.replay_seconds)}
                  </span>
                ),
              },
              {
                id: "wall_seconds",
                header: t("evidence.wallTime"),
                accessorFn: (r) => r.segment.wall_seconds ?? -1,
                cell: ({ row: { original: r } }) => (
                  <span className="font-mono whitespace-nowrap">
                    {format(r.segment.wall_seconds)}
                  </span>
                ),
              },
            ]}
          />
      )}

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
    </Stack>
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
              <CellLink cell={r.cell}>
                {r.cell.scenario +
                  " / " +
                  r.cell.variant +
                  " · " +
                  r.cell.seed +
                  " · " +
                  r.cell.policy}
              </CellLink>
            ),
          },
          {
            header: t("evidence.source"),
            cell: ({ row: { original: r } }) => <Source source={r.source} />,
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
            <span>
              {r.scenario} / {r.variant}
            </span>
          ),
        },
        {
          header: t("evidence.source"),
          cell: ({ row: { original: r } }) => <Source source={r.source} />,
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

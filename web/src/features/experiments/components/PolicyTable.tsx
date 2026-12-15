import type { ColumnDef } from "@tanstack/react-table";
import { useTranslation } from "react-i18next";
import { Table } from "@/shared/components/data-display/Table";
import type { Cell } from "@/features/experiments/types";
import { cellValue } from "@/features/experiments/metrics";
import { CellLink } from "./CellLink";

const pools = ["verify_opened", "train_opened", "gate_opened"] as const;
const colors = ["fill-chart-1", "fill-chart-2", "fill-chart-3"];
const performance = [
  "detection_rate",
  "missed_degradation_rate",
  "false_trigger_rate",
  "triggers",
  "train",
  "promote",
  "cbpe_mae",
  "atc_mae",
] as const;
const total = (cell: Cell) =>
  cell.verify_opened + cell.train_opened + cell.gate_opened;

function LabelBar({ cell, max }: { cell: Cell; max: number }) {
  const { t } = useTranslation("experiments");
  const label = pools
    .map((key) => t("metrics." + key) + " " + cell[key])
    .join(", ");
  return (
    <svg
      role="img"
      aria-label={label}
      className="h-5 w-40 rounded-compact bg-muted"
      viewBox={`0 0 ${max} 1`}
      preserveAspectRatio="none"
    >
      {pools.map((key, i) => (
        <rect
          key={key}
          className={colors[i]}
          x={pools.slice(0, i).reduce((sum, pool) => sum + cell[pool], 0)}
          width={cell[key]}
          height={1}
        />
      ))}
    </svg>
  );
}

export function PolicyTable({ cells, cost }: { cells: Cell[]; cost: boolean }) {
  const { t, i18n } = useTranslation("experiments");
  const max = Math.max(1, ...cells.map(total));
  const columns: ColumnDef<Cell>[] = [
    {
      header: t("scenario"),
      cell: ({ row: { original: c } }) => (
        <div className="whitespace-nowrap">
          {c.scenario} · {c.variant}
          <div className="text-style-caption text-color-muted-foreground">
            {t("seed")} {c.seed}
          </div>
        </div>
      ),
    },
    {
      header: t("policy"),
      cell: ({ row }) => (
        <>
          <CellLink cell={row.original} />
          {row.original.source && (
            <div className="text-style-caption text-color-muted-foreground">
              {t("source." + row.original.source)}
            </div>
          )}
        </>
      ),
    },
  ];
  if (cost)
    columns.push(
      {
        header: t("costChart"),
        cell: ({ row }) => <LabelBar cell={row.original} max={max} />,
      },
      { header: t("total"), cell: ({ row }) => total(row.original) },
      {
        header: t("positives"),
        cell: ({ row: { original: c } }) =>
          c.verify_positives + c.train_positives + c.gate_positives,
      },
    );
  for (const metric of cost ? (["detection_rate"] as const) : performance) {
    columns.push({
      header: t("metrics." + metric),
      cell: ({ row }) => (
        <span className="whitespace-nowrap">
          {cellValue(row.original, metric, i18n.language, t("undefined"))}
        </span>
      ),
    });
  }
  if (cost)
    pools.forEach((key, i) =>
      columns.push({
        id: key,
        header: () => (
          <span className="inline-flex items-center gap-2">
            <svg aria-hidden="true" width="12" height="12">
              <rect width="12" height="12" className={colors[i]} />
            </svg>
            {t("metrics." + key)}
          </span>
        ),
        cell: ({ row }) => row.original[key],
      }),
    );
  return <Table data={cells} columns={columns} emptyMessage={t("noResults")} />;
}

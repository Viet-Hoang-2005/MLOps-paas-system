import { useTranslation } from "react-i18next";
import { Table } from "@/shared/components/data-display/Table";
import { Badge } from "@/shared/components/ui/Badge";
import type {
  Cell,
  BlockedCell,
  Metric,
  Filters,
} from "@/features/experiments/types";
import { cellValue, policyName } from "@/features/experiments/metrics";
import { CellLink } from "./CellLink";

const scenarios = ["S0", "S1", "S2", "S3", "S4", "S5"];
const policies = ["B0", "B1", "B2", "B3", "B4", "B5", "B2-ATC"];

export function Matrix({
  cells,
  blocked,
  metric,
  filters,
}: {
  cells: Cell[];
  blocked: BlockedCell[];
  metric: Metric;
  filters: Filters;
}) {
  const { t, i18n } = useTranslation("experiments");
  const entries = [...cells, ...blocked];
  const headers = new Set(filters.policy ? [filters.policy] : policies);
  const episodes = new Map<string, Map<string, Cell | BlockedCell>>();
  for (const cell of entries) {
    const key = policyName(cell.policy, cell.ablation);
    headers.add(key);
    const row =
      episodes.get(cell.episode) ?? new Map<string, Cell | BlockedCell>();
    row.set(key, cell);
    episodes.set(cell.episode, row);
  }
  const rows = (filters.scenario ? [filters.scenario] : scenarios).flatMap(
    (scenario) => {
      const keys = [
        ...new Set(
          entries.filter((c) => c.scenario === scenario).map((c) => c.episode),
        ),
      ].sort();
      return (keys.length ? keys : [""]).map((episode) => {
        const items = episodes.get(episode);
        const first = items?.values().next().value;
        return { scenario, items, variant: first?.variant, seed: first?.seed };
      });
    },
  );
  return (
    <Table
      data={rows}
      className="[&_tr>:first-child]:sticky [&_tr>:first-child]:left-0 [&_td:first-child]:bg-surface [&_th:first-child]:bg-muted"
      columns={[
        {
          header: t("scenario"),
          cell: ({ row: { original: r } }) => (
            <div className="max-w-32 break-words text-style-body-strong">
              {r.scenario} {r.variant}
              <div className="text-style-caption text-color-muted-foreground">
                {r.seed}
              </div>
            </div>
          ),
        },
        ...Array.from(headers, (header) => ({
          header,
          cell: ({ row }: { row: { original: (typeof rows)[number] } }) => {
            const item = row.original.items?.get(header);
            if (!item)
              return (
                <span className="whitespace-nowrap text-style-caption text-color-muted-foreground">
                  {t("notRun")}
                </span>
              );
            if (item.status === "BLOCKED")
              return (
                <>
                  <Badge variant="warning">{item.status}</Badge>
                  <div className="min-w-32 break-words text-style-caption">
                    {item.reason}
                  </div>
                </>
              );
            return (
              <div className="whitespace-nowrap">
                <CellLink cell={item}>
                  {cellValue(item, metric, i18n.language, t("undefined"))}
                </CellLink>
              </div>
            );
          },
        })),
      ]}
    />
  );
}

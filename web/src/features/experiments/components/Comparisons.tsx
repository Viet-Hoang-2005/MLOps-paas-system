import { useTranslation } from "react-i18next";
import { Table } from "@/shared/components/data-display/Table";
import type { Pair, Metric } from "@/features/experiments/types";
import { numberText, policyName } from "@/features/experiments/metrics";

export function Comparisons({
  pairs,
  metric,
}: {
  pairs: Pair[];
  metric: Metric;
}) {
  const { t, i18n } = useTranslation("experiments");
  const direction =
    metric === "primary" || metric === "detection_rate"
      ? "higher"
      : metric === "triggers" || metric === "ready_for_retrain"
        ? "neutral"
        : "lower";
  const filtered = pairs.filter((pair) => pair.metric === metric);
  return (
    <div className="flex flex-col gap-group">
      <p className="text-style-body text-color-muted-foreground">
        {t("delta", { metric: t("metrics." + metric) })} · {t(direction)}
      </p>
      <Table
        data={filtered}
        pageSize={filtered.length > 20 ? 20 : undefined}
        emptyMessage={t("noPairs")}
        columns={[
          { header: t("scenario"), accessorKey: "scenario" },
          { header: t("variant"), accessorKey: "variant" },
          {
            id: "control",
            header: t("control"),
            accessorFn: (p) => policyName(p.comparison, p.ablation),
          },
          {
            id: "mean",
            header: t("mean"),
            accessorFn: (p) => p.mean_b4_minus_comparison ?? Number.NEGATIVE_INFINITY,
            cell: ({ row: { original: p } }) =>
              numberText(
                p.mean_b4_minus_comparison,
                i18n.language,
                t("undefined"),
                true,
              ),
          },
          {
            id: "sd",
            header: t("sd"),
            accessorFn: (p) => p.sd_b4_minus_comparison ?? Number.NEGATIVE_INFINITY,
            cell: ({ row: { original: p } }) =>
              numberText(
                p.sd_b4_minus_comparison,
                i18n.language,
                t("sdUndefined"),
              ),
          },
          {
            id: "pairs",
            header: t("pairs"),
            accessorFn: (p) => p.paired_seeds.length,
          },
          {
            id: "pairSeeds",
            header: t("pairSeeds"),
            cell: ({ row }) => row.original.paired_seeds.join(", "),
          },
        ]}
      />
    </div>
  );
}

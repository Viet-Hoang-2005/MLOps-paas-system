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
  return (
    <div className="space-y-3">
      <p className="text-style-body">
        {t("delta", { metric: t("metrics." + metric) })} · {t(direction)}
      </p>
      <Table
        data={pairs.filter((pair) => pair.metric === metric)}
        emptyMessage={t("noPairs")}
        columns={[
          { header: t("scenario"), accessorKey: "scenario" },
          { header: t("variant"), accessorKey: "variant" },
          {
            header: t("control"),
            cell: ({ row: { original: p } }) =>
              policyName(p.comparison, p.ablation),
          },
          {
            header: t("mean"),
            cell: ({ row: { original: p } }) =>
              numberText(
                p.mean_b4_minus_comparison,
                i18n.language,
                t("undefined"),
                true,
              ),
          },
          {
            header: t("sd"),
            cell: ({ row: { original: p } }) =>
              numberText(
                p.sd_b4_minus_comparison,
                i18n.language,
                t("sdUndefined"),
              ),
          },
          {
            header: t("pairs"),
            cell: ({ row }) => row.original.paired_seeds.length,
          },
          {
            header: t("pairSeeds"),
            cell: ({ row }) => row.original.paired_seeds.join(", "),
          },
        ]}
      />
    </div>
  );
}

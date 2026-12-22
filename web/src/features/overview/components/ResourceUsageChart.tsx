import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useRuntimeMetrics } from "@/features/overview/hooks/useRuntimeMetrics";
import { Card } from "@/shared/components/ui/Card";
import { Chart } from "@/shared/components/data-display/Chart";
import { Select } from "@/shared/components/ui/Select";
import { Title } from "@/shared/components/layout/Title";
import { formatDateTime, formatNumber } from "@/shared/i18n/formatters";

export function ResourceUsageChart({
  projectId,
  deploymentId,
}: {
  projectId: string;
  deploymentId: string;
}) {
  const { t, i18n } = useTranslation("overview");
  const [window, setWindow] = useState("1h");
  const metrics = useRuntimeMetrics(projectId, deploymentId, window);
  const realtime = metrics.data?.mode !== "history";

  const getMetricUnit = (key: "cpu" | "memory" | "requests") => {
    switch (key) {
      case "cpu":
        return "cores";
      case "memory":
        return "MiB";
      case "requests":
        return "req/s";
    }
  };

  return (
    <Card as="section" padding="lg" className="flex flex-col gap-page">
      <Title
        title={t("workflow.resourceUsage")}
        subtitle={
          metrics.data?.mode === "history"
            ? t("workflow.historyHint")
            : metrics.data?.mode === "realtime"
              ? t("workflow.realtimeHint")
              : undefined
        }
        action={
          !realtime ? (
            <div className="w-48">
              <Select
                value={window}
                onChange={setWindow}
                options={["15m", "1h", "24h"].map((value) => ({
                  value,
                  label: t(`workflow.range_${value}`),
                }))}
              />
            </div>
          ) : undefined
        }
      />

      <div className="grid gap-4 md:grid-cols-3">
        {(["cpu", "memory", "requests"] as const).map((key) => {
          const rawSamples: Array<[number, number | null]> = realtime
            ? (metrics.data?.points ?? []).map((point) => [
                point.timestamp,
                point[key],
              ])
            : (metrics.data?.series?.[key]?.[0]?.values ?? []).map(
                ([timestamp, value]) => [timestamp, Number(value)],
              );
          const data = rawSamples.map(([timestamp, value]) => ({
            timestamp,
            value,
          }));
          const current = metrics.isError ? null : rawSamples.at(-1)?.[1];
          const available = current !== null && current !== undefined;
          const unit = getMetricUnit(key);

          return (
            <div
              key={key}
              className="flex flex-col justify-between rounded-surface border border-border bg-muted/20 p-4"
            >
              <div>
                <h4 className="text-style-heading text-color-foreground">
                  {t(`workflow.metric_${key}`)}
                </h4>
                <p className="text-style-metric text-color-foreground">
                  {available
                    ? formatNumber(Number(current), i18n.language, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })
                    : "–"}
                </p>
              </div>

              <div className="mt-4">
                <Chart
                  data={data}
                  valueFormatter={(val: number) =>
                    `${formatNumber(val, i18n.language, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })} ${unit}`
                  }
                  timeFormatter={(ts: number) =>
                    formatDateTime(ts * 1000, i18n.language, {
                      timeStyle: "medium",
                    })
                  }
                  emptyText={t(
                    metrics.isError || metrics.data?.status === "unavailable"
                      ? "workflow.unavailable"
                      : "workflow.noData",
                  )}
                />
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

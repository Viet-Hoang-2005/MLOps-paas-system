import { Gauge } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { formatNumber } from "@/shared/i18n/formatters";
import { AttributeCardShell } from "./AttributeCardShell";

export interface MetricsCardProps {
  metrics?: Record<string, unknown> | null;
  summarySources?: Record<string, string>;
  filename?: string;
  onRequestRemove?: () => void;
  emptyState?: ReactNode;
  className?: string;
}

export function MetricsCard({
  metrics,
  summarySources,
  filename,
  onRequestRemove,
  emptyState = null,
  className,
}: MetricsCardProps) {
  const { t, i18n } = useTranslation("common");
  const hasMetrics = Boolean(metrics && Object.keys(metrics).length > 0);

  if (!hasMetrics) {
    return <>{emptyState}</>;
  }

  return (
    <AttributeCardShell
      icon={<Gauge className="h-5 w-5 text-color-primary" />}
      title={t("modelAttributes.metricsTitle")}
      filename={filename}
      onRequestRemove={onRequestRemove}
      removeLabel={t("modelAttributes.removeAttribute")}
      className={className}
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
        {Object.entries(metrics!).map(([key, val]) => {
          const formattedVal =
            typeof val === "number"
              ? Number.isInteger(val)
                ? val.toLocaleString()
                : formatNumber(val, i18n.language, {
                    maximumFractionDigits: 6,
                  })
              : String(val);
          const source = summarySources?.[key];
          const sourceLabel =
            source === "supplemental"
              ? t("modelAttributes.supplementalSource")
              : source === "registered"
                ? t("modelAttributes.registeredSource")
                : source;

          return (
            <div
              key={key}
              className="flex flex-col justify-between rounded-surface border border-border bg-muted p-4"
            >
              <span
                className="truncate text-style-caption text-color-muted-foreground"
                title={key}
              >
                {key}
              </span>
              {sourceLabel && (
                <span className="text-style-caption text-color-muted-foreground">
                  {sourceLabel}
                </span>
              )}
              <span
                className="mt-2 truncate font-mono text-style-heading text-color-foreground"
                title={String(val)}
              >
                {formattedVal}
              </span>
            </div>
          );
        })}
      </div>
    </AttributeCardShell>
  );
}

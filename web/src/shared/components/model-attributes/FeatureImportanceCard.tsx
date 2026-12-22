import { BarChart3 } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ModelInsightItem } from "@/shared/types/modelAttributes";
import { Button } from "@/shared/components/ui/Button";
import { formatNumber } from "@/shared/i18n/formatters";
import { AttributeCardShell } from "./AttributeCardShell";

export interface FeatureImportanceCardProps {
  featureImportance?: { items?: ModelInsightItem[] } | null;
  insights?: { kind?: string; items?: ModelInsightItem[] } | null;
  summarySource?: string | null;
  filename?: string;
  onRequestRemove?: () => void;
  emptyState?: ReactNode;
  className?: string;
}

export function FeatureImportanceCard({
  featureImportance,
  insights,
  summarySource,
  filename,
  onRequestRemove,
  emptyState = null,
  className,
}: FeatureImportanceCardProps) {
  const { t, i18n } = useTranslation("common");
  const [showAllInsights, setShowAllInsights] = useState(false);

  const insightItems: ModelInsightItem[] = useMemo(() => {
    const raw = featureImportance?.items || insights?.items;
    if (!raw) return [];
    return [...raw]
      .filter((item) => Number.isFinite(item.value))
      .sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  }, [featureImportance, insights]);

  const maxInsightValue = useMemo(() => {
    if (insightItems.length === 0) return 1;
    return Math.max(...insightItems.map((item) => Math.abs(item.value)), 1e-10);
  }, [insightItems]);

  if (insightItems.length === 0) {
    return <>{emptyState}</>;
  }

  const displayedInsights = showAllInsights
    ? insightItems
    : insightItems.slice(0, 10);

  const sourceLabel =
    summarySource === "supplemental"
      ? t("modelAttributes.supplementalSource")
      : summarySource === "registered"
        ? t("modelAttributes.registeredSource")
        : summarySource;

  return (
    <AttributeCardShell
      icon={<BarChart3 className="h-5 w-5 text-color-primary" />}
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span>{t("modelAttributes.featureImportanceTitle")}</span>
          {sourceLabel && (
            <span className="text-style-caption text-color-muted-foreground">
              {sourceLabel}
            </span>
          )}
          <span className="text-style-caption text-color-muted-foreground">
            ({t("modelAttributes.totalFeatures")}: {insightItems.length})
          </span>
        </span>
      }
      filename={filename}
      extraActions={
        insightItems.length > 10 ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowAllInsights(!showAllInsights)}
          >
            {showAllInsights
              ? t("modelAttributes.showTopFeatures", { count: 10 })
              : t("modelAttributes.showAllFeatures", {
                  count: insightItems.length,
                })}
          </Button>
        ) : undefined
      }
      onRequestRemove={onRequestRemove}
      removeLabel={t("modelAttributes.removeFeatureImportance")}
      className={className}
    >
      <div className="flex flex-col gap-group">
        {displayedInsights.map((item, index) => {
          const absVal = Math.abs(item.value);
          const percentage = (absVal / maxInsightValue) * 100;
          const formattedValue = formatNumber(item.value, i18n.language, {
            maximumFractionDigits: 6,
          });

          return (
            <div
              key={`${item.name}:${item.class_name ?? ""}:${index}`}
              className="flex flex-col gap-tight"
            >
              <div className="flex items-center justify-between gap-4 text-style-caption">
                <span className="font-mono text-color-foreground">
                  {item.name}
                  {item.class_name ? ` · ${item.class_name}` : ""}
                </span>
                <span className="font-mono text-color-muted-foreground">
                  {formattedValue}
                </span>
              </div>
              <div
                aria-hidden
                className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
              >
                <div
                  className={`h-full rounded-full transition-all duration-300 ease-out ${
                    item.value < 0 ? "bg-chart-2" : "bg-chart-1"
                  }`}
                  style={{ width: `${percentage}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </AttributeCardShell>
  );
}

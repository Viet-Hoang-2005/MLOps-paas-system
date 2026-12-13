import { Layers } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ModelInsightsSummary } from "@/shared/types/modelAttributes";
import { CodeBlock } from "@/shared/components/viewers/CodeBlock";
import { AttributeCardShell } from "./AttributeCardShell";

export interface InsightsCardProps {
  insights?: ModelInsightsSummary | Record<string, unknown> | null;
  summarySource?: string | null;
  filename?: string;
  onRequestRemove?: () => void;
  emptyState?: ReactNode;
  className?: string;
}

export function InsightsCard({
  insights,
  summarySource,
  filename,
  onRequestRemove,
  emptyState = null,
  className,
}: InsightsCardProps) {
  const { t } = useTranslation("common");

  const hasInsights = Boolean(
    insights &&
    typeof insights === "object" &&
    Object.keys(insights).length > 0 &&
    !(
      insights.kind === "feature_importance" &&
      Object.keys(insights).length <= 2
    ),
  );

  if (!hasInsights) {
    return <>{emptyState}</>;
  }

  const sourceLabel =
    summarySource === "supplemental"
      ? t("modelAttributes.supplementalSource")
      : summarySource === "registered"
        ? t("modelAttributes.registeredSource")
        : summarySource;

  return (
    <AttributeCardShell
      icon={<Layers className="h-5 w-5 text-color-primary" />}
      title={
        <span className="flex items-center gap-2">
          {t("modelAttributes.insightsTitle")}
          {sourceLabel && (
            <span className="text-style-caption text-color-muted-foreground">
              {sourceLabel}
            </span>
          )}
        </span>
      }
      filename={filename}
      onRequestRemove={onRequestRemove}
      removeLabel={t("modelAttributes.removeAttribute")}
      className={className}
    >
      <CodeBlock>{JSON.stringify(insights, null, 2)}</CodeBlock>
    </AttributeCardShell>
  );
}

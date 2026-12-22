import { ListTree } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AttributeCardShell } from "./AttributeCardShell";

export interface LabelMappingCardProps {
  labelMapping?: { filename?: string; mapping?: unknown } | null;
  filename?: string;
  onRequestRemove?: () => void;
  emptyState?: ReactNode;
  className?: string;
}

export function LabelMappingCard({
  labelMapping,
  filename,
  onRequestRemove,
  emptyState = null,
  className,
}: LabelMappingCardProps) {
  const { t } = useTranslation("common");

  const effectiveFilename = filename || labelMapping?.filename;

  const labelMappingEntries = useMemo<[string, string][]>(() => {
    if (!labelMapping?.mapping) return [];
    if (Array.isArray(labelMapping.mapping)) {
      return labelMapping.mapping.map((val, idx) => [String(idx), String(val)]);
    }
    if (
      typeof labelMapping.mapping === "object" &&
      labelMapping.mapping !== null
    ) {
      return Object.entries(labelMapping.mapping).map(([k, v]) => [
        k,
        typeof v === "object" ? JSON.stringify(v) : String(v),
      ]);
    }
    return [];
  }, [labelMapping]);

  if (!labelMapping?.mapping || labelMappingEntries.length === 0) {
    return <>{emptyState}</>;
  }

  return (
    <AttributeCardShell
      icon={<ListTree className="h-5 w-5 text-color-primary" />}
      title={t("modelAttributes.labelMappingTitle")}
      filename={effectiveFilename}
      onRequestRemove={onRequestRemove}
      removeLabel={t("modelAttributes.removeLabelMapping")}
      className={className}
    >
      <div className="flex flex-col gap-group">
        {labelMappingEntries.map(([k, v]) => (
          <div key={k} className="flex items-center gap-2 py-1">
            <div
              className="flex h-9 min-w-10 shrink-0 items-center justify-center rounded-surface border border-border bg-muted px-3 font-mono text-style-body font-semibold text-color-foreground shadow-card"
              title={k}
            >
              {k}
            </div>
            <div className="relative flex min-w-6 flex-1 items-center">
              <div className="h-px w-full bg-border" />
            </div>
            <div
              className="flex h-9 max-w-[65%] shrink-0 items-center truncate rounded-surface border border-border bg-muted/50 px-4 font-mono text-style-body font-semibold text-color-foreground shadow-card"
              title={v}
            >
              <span className="truncate">{v}</span>
            </div>
          </div>
        ))}
      </div>
    </AttributeCardShell>
  );
}

import { SlidersHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AttributeCardShell } from "./AttributeCardShell";

export interface HyperparametersCardProps {
  params?: Record<string, unknown> | null;
  summarySources?: Record<string, string>;
  filename?: string;
  onRequestRemove?: () => void;
  emptyState?: ReactNode;
  className?: string;
}

export function HyperparametersCard({
  params,
  summarySources,
  filename,
  onRequestRemove,
  emptyState = null,
  className,
}: HyperparametersCardProps) {
  const { t } = useTranslation("common");
  const hasParams = Boolean(params && Object.keys(params).length > 0);

  if (!hasParams) {
    return <>{emptyState}</>;
  }

  return (
    <AttributeCardShell
      icon={<SlidersHorizontal className="h-5 w-5 text-color-primary" />}
      title={t("modelAttributes.paramsTitle")}
      filename={filename}
      onRequestRemove={onRequestRemove}
      removeLabel={t("modelAttributes.removeHyperparameters")}
      className={className}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {Object.entries(params!).map(([key, val]) => {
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
              className="rounded-surface border border-border bg-muted p-3"
            >
              <div
                className="truncate text-style-caption text-color-muted-foreground"
                title={key}
              >
                {key}
              </div>
              {sourceLabel && (
                <div className="text-style-caption text-color-muted-foreground">
                  {sourceLabel}
                </div>
              )}
              <div
                className="mt-1 truncate font-mono text-style-body text-color-foreground"
                title={String(val)}
              >
                {typeof val === "object" ? JSON.stringify(val) : String(val)}
              </div>
            </div>
          );
        })}
      </div>
    </AttributeCardShell>
  );
}

import { Button } from "@/shared/components/ui/Button";
import { cn } from "@/shared/lib/cn";
import { RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

export interface FilterBarProps {
  children: ReactNode;
  actions?: ReactNode;
  hasActiveFilters?: boolean;
  onReset?: () => void;
  resetLabel?: string;
  className?: string;
}

export function FilterBar({
  children,
  actions,
  hasActiveFilters = false,
  onReset,
  resetLabel,
  className,
}: FilterBarProps) {
  const { t } = useTranslation("common");

  return (
    <div
      className={cn(
        "flex flex-col gap-group sm:flex-row sm:flex-wrap sm:items-center sm:justify-between",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-group">
        {children}
        {hasActiveFilters && onReset && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            icon={<RotateCcw className="h-3.5 w-3.5" />}
            onClick={onReset}
          >
            {resetLabel ?? t("actions.resetFilters")}
          </Button>
        )}
      </div>
      {actions && (
        <div className="flex shrink-0 flex-wrap items-center gap-inline">
          {actions}
        </div>
      )}
    </div>
  );
}

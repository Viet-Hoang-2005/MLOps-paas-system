import { ArrowLeft, ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/shared/components/ui/Button";
import { cn } from "@/shared/lib/cn";

export interface PaginationProps {
  page: number;
  totalPages?: number;
  canPrevious?: boolean;
  canNext?: boolean;
  loading?: boolean;
  summary?: ReactNode;
  onPageChange: (nextPage: number) => void;
  className?: string;
}

export function Pagination({
  page,
  totalPages,
  canPrevious,
  canNext,
  loading = false,
  summary,
  onPageChange,
  className,
}: PaginationProps) {
  const { t } = useTranslation("common");
  const prevDisabled =
    loading || (canPrevious !== undefined ? !canPrevious : page <= 1);
  const nextDisabled =
    loading ||
    (canNext !== undefined
      ? !canNext
      : totalPages !== undefined
        ? page >= totalPages
        : false);

  return (
    <div
      className={cn(
        "flex items-center gap-3 pt-3",
        summary ? "justify-between" : "justify-end",
        className,
      )}
    >
      {summary && (
        <span className="text-style-body text-color-muted-foreground">
          {summary}
        </span>
      )}
      <div className="flex items-center gap-3">
        <Button
          size="icon"
          variant="ghost"
          icon={<ArrowLeft className="h-4 w-4" />}
          disabled={prevDisabled}
          onClick={() => onPageChange(page - 1)}
          aria-label={t("pagination.previous")}
        />
        <span className="text-style-body text-color-foreground">
          {totalPages !== undefined ? `${page} / ${totalPages}` : page}
        </span>
        <Button
          size="icon"
          variant="ghost"
          icon={<ArrowRight className="h-4 w-4" />}
          disabled={nextDisabled}
          onClick={() => onPageChange(page + 1)}
          aria-label={t("pagination.next")}
        />
      </div>
    </div>
  );
}

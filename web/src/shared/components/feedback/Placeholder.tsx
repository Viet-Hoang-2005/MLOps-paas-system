import { AlertCircle, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/shared/components/ui/Button";
import { cn } from "@/shared/lib/cn";

export interface PlaceholderProps {
  title?: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
  additional?: ReactNode;
  additionalClassName?: string;
  className?: string;
  role?: string;
  variant?: "empty" | "error";
  compact?: boolean;
  headingAs?: "h1" | "h2";
  onRetry?: () => void;
  children?: ReactNode;
}

export function Placeholder({
  title,
  description,
  icon,
  action,
  additional,
  additionalClassName,
  className,
  role,
  variant = "empty",
  compact = false,
  headingAs = "h2",
  onRetry,
  children,
}: PlaceholderProps) {
  const { t } = useTranslation("common");
  const isError = variant === "error";
  const resolvedRole = role ?? (isError ? "alert" : undefined);
  const resolvedIcon =
    icon ?? (isError ? <AlertCircle className="h-6 w-6" /> : null);
  const resolvedAction =
    action ??
    (onRetry ? (
      <Button
        variant="secondary"
        size={compact ? "sm" : "md"}
        icon={<RefreshCw className="h-4 w-4" />}
        onClick={onRetry}
      >
        {t("actions.retry")}
      </Button>
    ) : null);

  const HeadingTag = headingAs;

  return (
    <section
      role={resolvedRole}
      className={cn(
        "flex flex-col rounded-surface border border-dashed border-border bg-surface",
        compact ? "px-5 py-6" : "flex-1 px-8 py-10",
        className,
      )}
    >
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        {resolvedIcon && (
          <div
            className={cn(
              "mb-3 flex items-center justify-center rounded-surface",
              compact ? "h-10 w-10" : "h-12 w-12",
              isError
                ? "bg-danger-subtle text-color-danger"
                : "bg-muted text-color-foreground",
            )}
          >
            {resolvedIcon}
          </div>
        )}
        {additional &&
          (typeof additional === "string" || typeof additional === "number" ? (
            <p
              className={cn(
                "mb-2 text-style-overline uppercase text-color-muted-foreground",
                additionalClassName,
              )}
            >
              {additional}
            </p>
          ) : (
            <div
              className={cn(
                "mb-2 text-style-overline uppercase text-color-muted-foreground",
                additionalClassName,
              )}
            >
              {additional}
            </div>
          ))}
        {title && (
          <HeadingTag
            className={cn(
              compact
                ? "mb-1.5 text-style-heading text-color-foreground"
                : "mb-3 text-style-page-title font-bold text-color-foreground",
            )}
          >
            {title}
          </HeadingTag>
        )}
        {description && (
          <p
            className={cn(
              "max-w-lg text-style-body",
              isError && !title
                ? "text-color-danger"
                : "text-color-muted-foreground",
            )}
          >
            {description}
          </p>
        )}
        {children}
        {resolvedAction && (
          <div className={compact ? "mt-4" : "mt-6"}>{resolvedAction}</div>
        )}
      </div>
    </section>
  );
}

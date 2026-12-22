import type { ReactNode } from "react";
import { cn } from "@/shared/lib/cn";

export interface InfoItemProps {
  label: ReactNode;
  value?: ReactNode;
  children?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  variant?: "plain" | "muted";
  className?: string;
  labelClassName?: string;
  valueClassName?: string;
}

export function InfoItem({
  label,
  value,
  children,
  icon,
  action,
  variant = "plain",
  className,
  labelClassName,
  valueClassName,
}: InfoItemProps) {
  const content = value ?? children;

  if (variant === "muted") {
    return (
      <div
        className={cn(
          "flex items-center justify-between gap-2 rounded-surface border border-border bg-muted px-3 py-2.5",
          className,
        )}
      >
        <div className="flex min-w-0 items-center gap-group">
          {icon && (
            <span
              className="shrink-0 text-color-muted-foreground"
              aria-hidden="true"
            >
              {icon}
            </span>
          )}
          <div className="min-w-0">
            <p
              className={cn(
                "text-style-overline uppercase text-color-muted-foreground",
                labelClassName,
              )}
            >
              {label}
            </p>
            <div
              className={cn(
                "truncate text-style-body text-color-foreground",
                valueClassName,
              )}
            >
              {content}
            </div>
          </div>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
    );
  }

  return (
    <div className={cn("flex items-start justify-between gap-2", className)}>
      <div className="flex min-w-0 flex-1 flex-col justify-start">
        <div
          className={cn(
            "flex items-center gap-1.5 text-style-body text-color-muted-foreground",
            labelClassName,
          )}
        >
          {icon}
          <span>{label}</span>
        </div>
        <div
          className={cn(
            "mt-1 flex min-h-7 items-center text-style-section-title text-color-foreground",
            valueClassName,
          )}
        >
          {content}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export default InfoItem;

import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/shared/lib/cn";

export interface CardProps extends HTMLAttributes<HTMLElement> {
  as?: "div" | "section" | "aside" | "article";
  padding?: "none" | "sm" | "md" | "lg";
  elevated?: boolean;
}

const paddingClasses: Record<NonNullable<CardProps["padding"]>, string> = {
  none: "",
  sm: "p-4",
  md: "p-5",
  lg: "p-6",
};

export function Card({
  as = "div",
  padding = "none",
  elevated = false,
  className,
  ...props
}: CardProps) {
  const Component = as;
  return (
    <Component
      className={cn(
        "rounded-surface border border-border bg-surface text-color-foreground",
        paddingClasses[padding],
        elevated && "shadow-card",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("flex flex-col gap-1.5 p-5 pb-0", className)}
      {...props}
    />
  );
}

export function CardContent({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-5", className)} {...props} />;
}

export function CardFooter({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("flex items-center gap-3 p-5 pt-0", className)}
      {...props}
    />
  );
}

export function CardSummary({
  label,
  value,
  helper,
  icon,
  tone = "default",
  className,
}: {
  label: string;
  value: ReactNode;
  helper?: string;
  icon?: ReactNode;
  tone?: "default" | "success" | "warning" | "error" | "info";
  className?: string;
}) {
  const iconColor =
    tone === "success"
      ? "text-color-success"
      : tone === "error"
        ? "text-color-danger"
        : tone === "warning"
          ? "text-color-warning"
          : tone === "info"
            ? "text-color-info"
            : "text-color-muted-foreground";

  return (
    <Card padding="sm" className={className}>
      <div className="flex items-center justify-between">
        <p className="text-style-overline uppercase text-color-muted-foreground">
          {label}
        </p>
        <div className={iconColor}>{icon}</div>
      </div>
      <p
        className="mt-2 truncate text-style-metric text-color-foreground"
        title={typeof value === "string" ? value : undefined}
      >
        {value}
      </p>
      {helper && (
        <p
          className="mt-1 truncate text-style-caption text-color-muted-foreground"
          title={helper}
        >
          {helper}
        </p>
      )}
    </Card>
  );
}

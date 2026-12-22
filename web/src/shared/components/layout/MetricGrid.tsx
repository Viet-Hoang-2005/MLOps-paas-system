import type { HTMLAttributes } from "react";
import { cn } from "@/shared/lib/cn";
import { GAP_CLASSES, type SpacingScale } from "./spacing";

const COLUMN_CLASSES = {
  2: "sm:grid-cols-2",
  3: "sm:grid-cols-2 lg:grid-cols-3",
  4: "sm:grid-cols-2 lg:grid-cols-4",
} as const;

export interface MetricGridProps extends HTMLAttributes<HTMLDivElement> {
  columns?: keyof typeof COLUMN_CLASSES;
  gap?: SpacingScale;
}

export function MetricGrid({
  columns = 4,
  gap = "group",
  className,
  ...props
}: MetricGridProps) {
  return (
    <div
      className={cn(
        "grid grid-cols-1",
        COLUMN_CLASSES[columns],
        GAP_CLASSES[gap],
        className,
      )}
      {...props}
    />
  );
}

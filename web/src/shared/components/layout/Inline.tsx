import type { HTMLAttributes } from "react";
import { cn } from "@/shared/lib/cn";
import { GAP_CLASSES, type SpacingScale } from "./spacing";

const ALIGN_CLASSES = {
  start: "items-start",
  center: "items-center",
  end: "items-end",
  stretch: "items-stretch",
  baseline: "items-baseline",
} as const;

const JUSTIFY_CLASSES = {
  start: "justify-start",
  center: "justify-center",
  end: "justify-end",
  between: "justify-between",
} as const;

export interface InlineProps extends HTMLAttributes<HTMLDivElement> {
  gap?: SpacingScale;
  align?: keyof typeof ALIGN_CLASSES;
  justify?: keyof typeof JUSTIFY_CLASSES;
  wrap?: boolean;
}

export function Inline({
  gap = "inline",
  align = "center",
  justify = "start",
  wrap = false,
  className,
  ...props
}: InlineProps) {
  return (
    <div
      className={cn(
        "flex",
        GAP_CLASSES[gap],
        ALIGN_CLASSES[align],
        JUSTIFY_CLASSES[justify],
        wrap && "flex-wrap",
        className,
      )}
      {...props}
    />
  );
}

import type { HTMLAttributes } from "react";
import { cn } from "@/shared/lib/cn";
import { GAP_CLASSES, type SpacingScale } from "./spacing";

export interface PageStackProps extends HTMLAttributes<HTMLDivElement> {
  gap?: SpacingScale;
  fillHeight?: boolean;
}

export function PageStack({
  gap = "page",
  fillHeight = false,
  className,
  ...props
}: PageStackProps) {
  return (
    <div
      className={cn(
        "flex flex-col",
        GAP_CLASSES[gap],
        fillHeight && "min-h-0 flex-1",
        className,
      )}
      {...props}
    />
  );
}

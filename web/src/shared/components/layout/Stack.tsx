import type { HTMLAttributes } from "react";
import { cn } from "@/shared/lib/cn";
import { GAP_CLASSES, type SpacingScale } from "./spacing";

export interface StackProps extends HTMLAttributes<HTMLElement> {
  as?: "div" | "section" | "article" | "form" | "aside";
  gap?: SpacingScale;
}

export function Stack({
  as = "div",
  gap = "section",
  className,
  ...props
}: StackProps) {
  const Component = as;
  return (
    <Component
      className={cn("flex flex-col", GAP_CLASSES[gap], className)}
      {...props}
    />
  );
}

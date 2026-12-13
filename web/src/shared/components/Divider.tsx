import { cn } from "@/shared/lib/cn";

export interface DividerProps {
  label?: string;
  className?: string;
}

export function Divider({ label, className }: DividerProps) {
  if (!label) {
    return (
      <hr
        role="separator"
        className={cn("w-full border-0 border-t border-border", className)}
      />
    );
  }

  return (
    <div
      role="separator"
      className={cn("flex w-full items-center gap-3", className)}
    >
      <div className="h-px flex-1 bg-border" />
      <span className="shrink-0 text-style-caption-strong text-color-muted-foreground">
        {label}
      </span>
      <div className="h-px flex-1 bg-border" />
    </div>
  );
}

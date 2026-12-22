import { useId, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/shared/lib/cn";

export interface CollapsibleSectionProps {
  title: ReactNode;
  badge?: ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
}

export function CollapsibleSection({
  title,
  badge,
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  children,
  className,
  contentClassName,
}: CollapsibleSectionProps) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const contentId = useId();
  const isOpen = controlledOpen ?? internalOpen;

  function toggle() {
    const next = !isOpen;
    if (controlledOpen === undefined) {
      setInternalOpen(next);
    }
    onOpenChange?.(next);
  }

  return (
    <div
      className={cn(
        "rounded-surface border border-border bg-surface",
        className,
      )}
    >
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={contentId}
        onClick={toggle}
        className="flex w-full items-center gap-inline rounded-surface px-section py-group text-left transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRight
          aria-hidden="true"
          className={cn(
            "h-4 w-4 shrink-0 text-color-muted-foreground transition-transform motion-reduce:transition-none",
            isOpen && "rotate-90",
          )}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-inline text-style-body-strong text-color-foreground">
            <span>{title}</span>
            {badge}
          </div>
        </div>
      </button>
      {isOpen && (
        <div
          id={contentId}
          className={cn("border-t border-border p-4", contentClassName)}
        >
          {children}
        </div>
      )}
    </div>
  );
}

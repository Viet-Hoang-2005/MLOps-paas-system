import type { ReactNode } from "react";
import type { ButtonProps } from "@/shared/components/ui/Button";
import { Button } from "@/shared/components/ui/Button";
import { cn } from "@/shared/lib/cn";

export interface ViewerActionItem {
  label: ReactNode;
  icon?: ReactNode;
  variant?: ButtonProps["variant"];
  disabled?: boolean;
  loading?: boolean;
  title?: string;
  className?: string;
  onClick?: () => void;
}

export interface ViewerHeaderProps {
  title: ReactNode;
  icon: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
  actionButtons?: readonly ViewerActionItem[];
  className?: string;
}

export function ViewerHeader({
  title,
  icon,
  badge,
  actions,
  actionButtons,
  className,
}: ViewerHeaderProps) {
  return (
    <div
      className={cn(
        "flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-muted px-4 py-2.5",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-group">
        {icon}
        {typeof title === "string" ? (
          <span className="truncate font-mono text-style-body font-semibold text-color-foreground">
            {title}
          </span>
        ) : (
          title
        )}
        {badge}
      </div>
      {(actions || (actionButtons && actionButtons.length > 0)) && (
        <div className="flex shrink-0 items-center gap-2">
          {actions}
          {actionButtons?.map((btn, index) => (
            <Button
              key={index}
              variant={btn.variant ?? "secondary"}
              size="sm"
              icon={btn.icon}
              loading={btn.loading}
              disabled={btn.disabled}
              title={btn.title}
              className={btn.className}
              onClick={btn.onClick}
            >
              {btn.label}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}

import { Card } from "@/shared/components/ui/Card";
import { cn } from "@/shared/lib/cn";
import type { ReactNode } from "react";

export interface DangerZoneProps {
  title: string;
  description?: string;
  action: ReactNode;
  children?: ReactNode;
  className?: string;
}

export function DangerZone({
  title,
  description,
  action,
  children,
  className,
}: DangerZoneProps) {
  return (
    <Card
      as="section"
      padding="md"
      className={cn("border-danger bg-surface space-y-4", className)}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h3 className="text-style-section-title text-color-danger">
            {title}
          </h3>
          {description && (
            <p className="text-style-body text-color-muted-foreground">
              {description}
            </p>
          )}
        </div>
        <div className="shrink-0">{action}</div>
      </div>
      {children}
    </Card>
  );
}

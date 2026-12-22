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
      className={cn("flex flex-col gap-section border-danger bg-surface", className)}
    >
      <div className="flex flex-col gap-section sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-col gap-tight">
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

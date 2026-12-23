import { FileCode, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Stack } from "@/shared/components/layout/Stack";
import { Title } from "@/shared/components/layout/Title";
import { cn } from "@/shared/lib/cn";

export interface AttributeCardShellProps {
  title: ReactNode;
  icon: ReactNode;
  filename?: string;
  extraActions?: ReactNode;
  onRequestRemove?: () => void;
  removeLabel?: string;
  className?: string;
  children: ReactNode;
}

export function AttributeCardShell({
  title,
  icon,
  filename,
  extraActions,
  onRequestRemove,
  removeLabel,
  className,
  children,
}: AttributeCardShellProps) {
  const hasActions = Boolean(filename || extraActions || onRequestRemove);

  return (
    <Card
      as="section"
      padding="lg"
      className={cn("flex flex-col justify-between", className)}
    >
      <Stack gap="group">
        <Title
          icon={icon}
          title={title}
          action={
            hasActions ? (
              <div className="flex flex-wrap items-center gap-2">
                {filename && (
                  <Badge
                    variant="neutral"
                    className="font-mono text-style-caption text-color-muted-foreground"
                  >
                    <FileCode className="h-3.5 w-3.5" />
                    <span>{filename}</span>
                  </Badge>
                )}
                {extraActions}
                {onRequestRemove && (
                  <Button
                    size="icon"
                    variant="ghost"
                    icon={<Trash2 className="h-4 w-4" />}
                    onClick={onRequestRemove}
                    title={removeLabel}
                    aria-label={removeLabel}
                    className="text-color-danger hover:text-color-danger-hover"
                  />
                )}
              </div>
            ) : undefined
          }
        />
        {children}
      </Stack>
    </Card>
  );
}

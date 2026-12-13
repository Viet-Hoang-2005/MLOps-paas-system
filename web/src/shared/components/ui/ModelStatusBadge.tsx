import { useTranslation } from "react-i18next";
import { Badge } from "@/shared/components/ui/Badge";

export interface ModelStatusBadgeProps {
  deletionState?: string | null;
  lifecycleStatus?: string | null;
  fallbackStatus?: string;
  className?: string;
}

export function ModelStatusBadge({
  deletionState,
  lifecycleStatus,
  fallbackStatus = "preview",
  className,
}: ModelStatusBadgeProps) {
  const { t } = useTranslation("common");
  const isDeleteFailed = deletionState === "delete_failed";
  const isDeleting = deletionState === "deleting";
  const resolvedLifecycle = lifecycleStatus ?? fallbackStatus;

  const statusKey = isDeleteFailed
    ? "delete_failed"
    : isDeleting
      ? "deleting"
      : resolvedLifecycle;

  const variant: "success" | "info" | "warning" | "danger" | "neutral" =
    isDeleteFailed
      ? "danger"
      : isDeleting
        ? "warning"
        : resolvedLifecycle === "running"
          ? "success"
          : resolvedLifecycle === "registered"
            ? "info"
            : "neutral";

  return (
    <Badge variant={variant} className={className}>
      {t(`statuses.${statusKey}`, { defaultValue: statusKey })}
    </Badge>
  );
}

import { Badge, type BadgeProps } from "@/shared/components/ui/Badge";
import { statusTone } from "@/shared/lib/statusTone";
import { useTranslation } from "react-i18next";

export interface StatusBadgeProps extends Omit<BadgeProps, "variant"> {
  status: string;
  label?: string;
}

export function StatusBadge({
  status,
  label,
  className,
  ...rest
}: StatusBadgeProps) {
  const { t } = useTranslation("common");
  const normalized = status.toLowerCase();
  const text =
    label ??
    t(`statuses.${normalized}`, {
      defaultValue: status,
    });

  return (
    <Badge variant={statusTone(normalized)} className={className} {...rest}>
      {text}
    </Badge>
  );
}

import { CopyButton } from "@/shared/components/ui/CopyButton";
import { cn } from "@/shared/lib/cn";
import { useTranslation } from "react-i18next";

export interface ResourceIdProps {
  value: string;
  maxLength?: number;
  copyable?: boolean;
  className?: string;
}

export function ResourceId({
  value,
  maxLength = 12,
  copyable = true,
  className,
}: ResourceIdProps) {
  const { t } = useTranslation("common");
  const display =
    value.length > maxLength ? `${value.slice(0, maxLength)}…` : value;

  return (
    <span className={cn("inline-flex items-center gap-1.5", className)}>
      <span
        className="font-mono text-style-caption text-color-foreground"
        title={value}
      >
        {display}
      </span>
      {copyable && (
        <CopyButton
          value={value}
          size="icon"
          variant="ghost"
          aria-label={t("actions.copyId")}
        />
      )}
    </span>
  );
}

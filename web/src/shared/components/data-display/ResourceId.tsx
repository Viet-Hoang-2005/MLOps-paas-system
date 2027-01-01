import { Link } from "react-router-dom";
import { CopyButton } from "@/shared/components/ui/CopyButton";
import { cn } from "@/shared/lib/cn";
import { shortenResourceId } from "@/shared/lib/resourceName";
import { useTranslation } from "react-i18next";

export {
  EditableResourceName,
  type EditableResourceNameProps,
} from "./EditableResourceName";

export interface ResourceIdProps {
  value: string | null | undefined;
  display?: string;
  maxLength?: number;
  copyable?: boolean;
  variant?: "inline" | "badge";
  to?: string;
  className?: string;
  codeClassName?: string;
}

export function ResourceId({
  value,
  display: displayProp,
  maxLength,
  copyable = true,
  variant = "inline",
  to,
  className,
  codeClassName,
}: ResourceIdProps) {
  const { t } = useTranslation("common");
  if (!value) return <span>—</span>;

  const display = displayProp ?? shortenResourceId(value, maxLength);
  const isBadge = variant === "badge";
  const textStyle = "text-style-body";
  const content = to ? (
    <Link
      to={to}
      className="rounded-compact text-color-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <code
        className={cn(
          "font-mono text-color-primary",
          textStyle,
          codeClassName,
        )}
        title={value}
      >
        {display}
      </code>
    </Link>
  ) : (
    <code
      className={cn(
        "font-mono text-color-foreground",
        textStyle,
        codeClassName,
      )}
      title={value}
    >
      {display}
    </code>
  );

  const wrapperClass = isBadge
    ? "inline-flex min-w-0 items-center gap-1.5 rounded-surface border border-border bg-muted px-2.5 py-0.5 font-normal text-color-muted-foreground"
    : "inline-flex min-w-0 items-center gap-1.5";

  if (!copyable) {
    return <span className={cn(wrapperClass, className)}>{content}</span>;
  }

  return (
    <span className={cn(wrapperClass, className)}>
      {content}
      <CopyButton
        value={value}
        size="icon"
        variant="ghost"
        className={isBadge ? "h-5 w-5 shrink-0" : undefined}
        aria-label={t("actions.copyId")}
      />
    </span>
  );
}

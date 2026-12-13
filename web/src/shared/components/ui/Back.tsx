import { ArrowLeft } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { Button } from "@/shared/components/ui/Button";
import { cn } from "@/shared/lib/cn";

export interface BackProps {
  title?: ReactNode;
  onBack?: () => void;
  to?: string;
  className?: string;
  titleClassName?: string;
  "aria-label"?: string;
  variant?: "auto" | "icon" | "inline";
}

export function Back({
  title,
  onBack,
  to,
  className = "",
  titleClassName = "",
  "aria-label": ariaLabelProp,
  variant = "auto",
}: BackProps) {
  const navigate = useNavigate();
  const { t } = useTranslation("common");

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (onBack) {
      onBack();
      return;
    }
    if (to) {
      navigate(to);
      return;
    }
    navigate(-1);
  };

  const defaultLabel = t("actions.back");
  const ariaLabel =
    ariaLabelProp || (typeof title === "string" ? title : defaultLabel);
  const tooltip =
    ariaLabelProp || (typeof title === "string" ? title : defaultLabel);

  if (variant === "icon" || (variant === "auto" && !title)) {
    return (
      <Button
        size="icon"
        variant="ghost"
        icon={<ArrowLeft className="h-5 w-5" />}
        onClick={handleClick}
        aria-label={ariaLabel}
        title={tooltip}
        className={className}
      />
    );
  }

  return (
    <Button
      variant="ghost"
      size="inline"
      icon={<ArrowLeft className="h-4 w-4" />}
      onClick={handleClick}
      aria-label={ariaLabel}
      title={tooltip}
      className={cn(
        "gap-2 font-medium hover:bg-transparent active:bg-transparent",
        className,
      )}
    >
      {title !== undefined && title !== null && (
        <span className={titleClassName}>{title}</span>
      )}
    </Button>
  );
}

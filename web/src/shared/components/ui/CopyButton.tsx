import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, type ButtonProps } from "@/shared/components/ui/Button";
import { toast } from "@/shared/lib/toastStore";

export interface CopyButtonProps extends Omit<
  ButtonProps,
  "onClick" | "icon" | "children"
> {
  value: string;
  label?: string;
  copiedLabel?: string;
  toastMessage?: string;
  errorToastMessage?: string;
  onCopied?: () => void;
}

export function CopyButton({
  value,
  label,
  copiedLabel,
  toastMessage,
  errorToastMessage,
  onCopied,
  variant = "ghost",
  size,
  title,
  "aria-label": ariaLabel,
  ...props
}: CopyButtonProps) {
  const { t } = useTranslation("common");
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (toastMessage) {
        toast.success(toastMessage);
      }
      onCopied?.();
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      if (errorToastMessage) {
        toast.error(errorToastMessage);
      }
    }
  };

  const resolvedSize = size ?? (label ? "sm" : "icon");
  const defaultTitle = title ?? label ?? t("actions.copy");

  return (
    <Button
      type="button"
      variant={variant}
      size={resolvedSize}
      icon={
        copied ? (
          <Check className="h-4 w-4 text-color-success" />
        ) : (
          <Copy className="h-4 w-4" />
        )
      }
      title={defaultTitle}
      aria-label={ariaLabel ?? defaultTitle}
      onClick={() => void handleCopy()}
      {...props}
    >
      {label ? (copied ? (copiedLabel ?? label) : label) : undefined}
    </Button>
  );
}

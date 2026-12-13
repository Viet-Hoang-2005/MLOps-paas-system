import { useId, type InputHTMLAttributes, type ReactNode } from "react";
import { cn } from "@/shared/lib/cn";

export interface CheckboxProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type" | "onChange"
> {
  label?: ReactNode;
  onCheckedChange?: (checked: boolean) => void;
}

export function Checkbox({
  id,
  label,
  checked,
  onCheckedChange,
  className,
  ...props
}: CheckboxProps) {
  const generatedId = useId();
  const inputId = id || generatedId;

  const input = (
    <input
      id={inputId}
      type="checkbox"
      checked={checked}
      onChange={(event) => onCheckedChange?.(event.target.checked)}
      className={cn(
        "h-4 w-4 shrink-0 cursor-pointer rounded-compact border border-input accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );

  if (!label) {
    return input;
  }

  return (
    <label
      htmlFor={inputId}
      className="inline-flex cursor-pointer items-center gap-2 text-style-body text-color-foreground"
    >
      {input}
      <span>{label}</span>
    </label>
  );
}

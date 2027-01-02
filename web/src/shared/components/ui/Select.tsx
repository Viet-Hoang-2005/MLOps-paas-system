import { cn } from "@/shared/lib/cn";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { useId, useState } from "react";

export interface SelectOption {
  value: string;
  label: ReactNode;
  badge?: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}

export interface SelectProps {
  id?: string;
  label?: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  value: string;
  size?: "sm" | "md" | "lg";
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  className?: string;
  wrapperClassName?: string;
  disabled?: boolean;
  required?: boolean;
  footer?: ReactNode;
  "aria-label"?: string;
}

const selectSizeClasses: Record<
  NonNullable<SelectProps["size"]>,
  string
> = {
  sm: "h-9 px-3",
  md: "h-10 px-3",
  lg: "h-12 px-4",
};

export function Select({
  id,
  label,
  hint,
  icon,
  value,
  size,
  onChange,
  options,
  placeholder = "Select an option",
  className,
  wrapperClassName,
  disabled = false,
  required = false,
  footer,
  "aria-label": ariaLabel,
}: SelectProps) {
  const generatedId = useId();
  const selectId = id || generatedId;
  const [open, setOpen] = useState(false);
  const selectedOption = options.find((opt) => opt.value === value);

  const selectNode = (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          id={selectId}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-required={required || undefined}
          disabled={disabled}
          aria-label={
            ariaLabel || (typeof label === "string" ? label : undefined)
          }
          className={cn(
            "group flex w-full items-center justify-between gap-3 rounded-surface border bg-surface text-left text-style-body transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/20",
            size ? selectSizeClasses[size] : "h-12 px-4",
            open ? "border-ring" : "border-input hover:border-input-hover",
            !selectedOption
              ? "text-color-muted-foreground"
              : "text-color-foreground",
            "disabled:cursor-not-allowed disabled:border-border disabled:bg-surface-disabled disabled:text-color-foreground-disabled disabled:hover:border-border",
            className,
          )}
        >
          <div className="flex min-w-0 flex-1 items-center justify-between gap-group">
            <div className="flex min-w-0 items-center gap-3">
              {icon && (
                <span
                  className="pointer-events-none shrink-0 text-color-muted-foreground group-disabled:text-color-foreground-disabled"
                  aria-hidden="true"
                >
                  {icon}
                </span>
              )}
              <span className="truncate text-style-body-strong">
                {selectedOption?.label || placeholder}
              </span>
              {selectedOption?.badge}
            </div>
            {selectedOption?.hint && (
              <span className="shrink-0 text-style-body text-color-muted-foreground font-normal group-disabled:text-color-foreground-disabled">
                {selectedOption.hint}
              </span>
            )}
          </div>
          <ChevronDown className="h-4 w-4 shrink-0 text-color-muted-foreground group-disabled:text-color-foreground-disabled" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={8}
          className="z-50 w-(--radix-popover-trigger-width) rounded-surface border border-border bg-surface p-1 shadow-overlay animate-fade-in"
        >
          <div className="max-h-72 overflow-y-auto">
            {options.map((option) => (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={value === option.value}
                disabled={option.disabled}
                onClick={() => {
                  if (option.disabled) return;
                  onChange(option.value);
                  setOpen(false);
                }}
                className={cn(
                  "flex min-h-10 w-full items-center justify-between gap-3 rounded-compact px-3 py-2 text-left hover:bg-surface-hover active:bg-surface-active",
                  option.disabled &&
                    "cursor-not-allowed opacity-40 hover:bg-transparent pointer-events-none",
                )}
              >
                <div className="flex min-w-0 flex-1 items-center justify-between gap-group">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="block truncate text-style-body-strong text-color-foreground">
                      {option.label}
                    </span>
                    {option.badge}
                  </div>
                  {option.hint && (
                    <span className="shrink-0 text-style-body text-color-muted-foreground font-normal">
                      {option.hint}
                    </span>
                  )}
                </div>
                <div className="flex h-4 w-4 shrink-0 items-center justify-center">
                  {value === option.value && (
                    <Check className="h-4 w-4 text-color-primary" />
                  )}
                </div>
              </button>
            ))}
          </div>
          {footer && (
            <div
              className="mt-1 border-t border-border pt-1"
              onClick={() => setOpen(false)}
            >
              {footer}
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );

  if (!label && !hint) {
    return selectNode;
  }

  return (
    <div className={cn("flex w-full flex-col gap-2", wrapperClassName)}>
      {label && (
        <label
          htmlFor={selectId}
          className={cn(
            "text-style-body-strong text-color-foreground",
            required && "after:ml-1 after:text-color-danger after:content-['*']",
          )}
        >
          {label}
        </label>
      )}
      {selectNode}
      {hint && (
        <span className="text-style-caption text-color-muted-foreground">
          {hint}
        </span>
      )}
    </div>
  );
}

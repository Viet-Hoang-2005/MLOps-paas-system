import {
  forwardRef,
  useId,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { cn } from "@/shared/lib/cn";

export interface TextAreaProps extends Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  "onChange"
> {
  label?: string;
  error?: string;
  helperText?: string;
  icon?: ReactNode;
  minHeight?: string;
  onChange?: (value: string) => void;
}

export const TextArea = forwardRef<HTMLTextAreaElement, TextAreaProps>(
  function TextArea(
    {
      id,
      label,
      error,
      helperText,
      icon,
      minHeight = "min-h-24",
      required,
      className,
      onChange,
      ...props
    },
    ref,
  ) {
    const generatedId = useId();
    const inputId = id || generatedId;
    const messageId = `${inputId}-message`;
    return (
      <div className="flex w-full flex-col gap-2">
        {label && (
          <label
            htmlFor={inputId}
            className={cn(
              "text-style-body-strong text-color-foreground",
              required &&
                "after:ml-1 after:text-color-danger after:content-['*']",
            )}
          >
            {label}
          </label>
        )}
        <div className="relative">
          {icon && (
            <span
              className="pointer-events-none absolute left-4 top-3.5 text-color-muted-foreground"
              aria-hidden="true"
            >
              {icon}
            </span>
          )}
          <textarea
            ref={ref}
            id={inputId}
            required={required}
            aria-invalid={Boolean(error) || undefined}
            aria-describedby={error || helperText ? messageId : undefined}
            onChange={(event) => onChange?.(event.target.value)}
            className={cn(
              minHeight,
              "w-full resize-y rounded-control border border-input bg-surface px-4 py-3 text-style-body text-color-foreground shadow-control outline-none transition-colors placeholder:text-color-muted-foreground hover:border-input-hover focus:border-ring focus:ring-2 focus:ring-ring/20 disabled:cursor-not-allowed disabled:border-border disabled:bg-surface-disabled disabled:text-color-foreground-disabled disabled:hover:border-border",
              icon && "pl-11",
              error &&
                "border-danger hover:border-danger focus:border-danger focus:ring-danger/20",
              className,
            )}
            {...props}
          />
        </div>
        {(error || helperText) && (
          <span
            id={messageId}
            role={error ? "alert" : undefined}
            className={cn(
              "text-style-caption",
              error ? "text-color-danger" : "text-color-muted-foreground",
            )}
          >
            {error || helperText}
          </span>
        )}
      </div>
    );
  },
);

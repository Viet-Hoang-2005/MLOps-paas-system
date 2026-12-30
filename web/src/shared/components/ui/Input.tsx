import {
  forwardRef,
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import { cn } from "@/shared/lib/cn";
import { Eye, EyeOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/shared/components/ui/Button";

export interface InputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  label?: string;
  error?: string;
  helperText?: string;
  icon?: ReactNode;
  rightElement?: ReactNode;
  size?: "sm" | "md" | "lg";
}

const inputSizeClasses: Record<NonNullable<InputProps["size"]>, string> = {
  sm: "h-9 px-3",
  md: "h-10 px-3",
  lg: "h-12 px-4",
};

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    label,
    error,
    helperText,
    icon,
    rightElement,
    size = "lg",
    required,
    className,
    id,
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
            required && "after:ml-1 after:text-color-danger after:content-['*']",
          )}
        >
          {label}
        </label>
      )}
      <div className="relative">
        {icon && (
          <span
            className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-color-muted-foreground"
            aria-hidden="true"
          >
            {icon}
          </span>
        )}
        <input
          ref={ref}
          id={inputId}
          required={required}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={error || helperText ? messageId : undefined}
          className={cn(
            `w-full rounded-surface
            border border-input bg-surface
            text-style-body text-color-foreground outline-none transition-colors
            placeholder:text-color-muted-foreground hover:border-input-hover focus:border-input-hover focus-visible:ring-2 focus-visible:ring-ring/20
            disabled:cursor-not-allowed disabled:border-border disabled:bg-surface-disabled disabled:text-color-foreground-disabled
            disabled:hover:border-border`,
            size ? inputSizeClasses[size] : "h-14 px-4",
            icon && "pl-11",
            rightElement && "pr-12",
            error &&
              "border-danger hover:border-danger focus:border-danger focus:ring-danger/15",
            className,
          )}
          {...props}
        />
        {rightElement && (
          <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center">
            {rightElement}
          </div>
        )}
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
});

export const InputPassword = forwardRef<HTMLInputElement, InputProps>(
  function InputPassword({ className, ...props }, ref) {
    const [showPassword, setShowPassword] = useState(false);
    const { t } = useTranslation("common");

    const togglePasswordVisibility = () => {
      setShowPassword((prev) => !prev);
    };

    const actionLabel = showPassword
      ? t("accessibility.hidePassword")
      : t("accessibility.showPassword");

    const toggleButton = (
      <Button
        size="icon"
        variant="ghost"
        onClick={togglePasswordVisibility}
        aria-label={actionLabel}
        title={actionLabel}
        icon={
          showPassword ? (
            <EyeOff className="h-5 w-5" />
          ) : (
            <Eye className="h-5 w-5" />
          )
        }
      />
    );

    return (
      <Input
        ref={ref}
        type={showPassword ? "text" : "password"}
        rightElement={toggleButton}
        className={className}
        {...props}
      />
    );
  },
);

import type { ElementType, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/shared/lib/cn";

export type StepLineColor = "primary" | "success" | "warning" | "danger";

export type StepLineState =
  | "pending"
  | "active"
  | "completed"
  | "failed"
  | "cancelled"
  | "skipped";

export interface StepLineStep {
  id: string;
  label: string;
  state: StepLineState;
  icon?: ElementType;
  content?: ReactNode;
  timestamp?: string;
  helper?: string;
  disabled?: boolean;
  color?: StepLineColor;
}

const colorTone: Record<
  StepLineColor,
  { active: string; completed: string; connector: string }
> = {
  primary: {
    active:
      "border-primary bg-primary/10 text-color-primary ring-4 ring-primary/10",
    completed: "border-primary bg-primary/10 text-color-primary",
    connector: "bg-primary",
  },
  success: {
    active:
      "border-success bg-success/10 text-color-success ring-4 ring-success/10",
    completed: "border-success bg-success/10 text-color-success",
    connector: "bg-success",
  },
  warning: {
    active:
      "border-warning bg-warning/10 text-color-warning ring-4 ring-warning/10",
    completed: "border-warning bg-warning/10 text-color-warning",
    connector: "bg-warning",
  },
  danger: {
    active:
      "border-danger bg-danger-subtle text-color-danger ring-4 ring-danger/10",
    completed: "border-danger bg-danger-subtle text-color-danger",
    connector: "bg-danger",
  },
};

const fixedStateTone: Record<
  Exclude<StepLineState, "active" | "completed">,
  string
> = {
  pending: "border-border bg-surface text-color-muted-foreground",
  failed:
    "border-danger bg-danger-subtle text-color-danger ring-4 ring-danger/10",
  cancelled:
    "border-warning bg-warning/10 text-color-warning ring-4 ring-warning/10",
  skipped: "border-border bg-muted text-color-muted-foreground opacity-60",
};

function resolveTone(state: StepLineState, color: StepLineColor): string {
  if (state === "active") return colorTone[color].active;
  if (state === "completed") return colorTone[color].completed;
  return fixedStateTone[state];
}

export interface StepLineProps {
  steps: StepLineStep[];
  color?: StepLineColor;
  orientation?: "horizontal" | "vertical";
  showLabels?: boolean;
  interactive?: boolean;
  onStepClick?: (step: StepLineStep, index: number) => void;
  canClickStep?: (
    step: StepLineStep,
    index: number,
    steps: StepLineStep[],
  ) => boolean;
  renderStep?: (
    step: StepLineStep,
    node: ReactNode,
    index: number,
  ) => ReactNode;
  className?: string;
  ariaLabel?: string;
}

export function StepLine({
  steps,
  color = "primary",
  orientation = "horizontal",
  showLabels = true,
  interactive = false,
  onStepClick,
  canClickStep,
  renderStep,
  className,
  ariaLabel,
}: StepLineProps) {
  const { t } = useTranslation("common");
  const isVertical = orientation === "vertical";

  return (
    <ol
      className={cn(
        isVertical
          ? "flex w-full flex-col items-center"
          : "flex min-w-150 w-full items-start justify-between",
        className,
      )}
      aria-label={ariaLabel ?? t("steps.progressLabel")}
    >
      {steps.map((step, index) => {
        const Icon = step.icon;
        const isLast = index === steps.length - 1;
        const stepColor = step.color ?? color;
        const finished = step.state === "completed";
        const isInteractive = interactive && Boolean(onStepClick);
        const allowed =
          isInteractive &&
          !step.disabled &&
          (canClickStep ? canClickStep(step, index, steps) : true);

        const iconEl =
          step.content !== undefined ? (
            step.content
          ) : Icon ? (
            <Icon
              className={
                step.state === "active"
                  ? "block h-5 w-5 shrink-0 animate-pulse"
                  : "block h-5 w-5 shrink-0"
              }
            />
          ) : null;

        const circleClass = cn(
          "relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 text-style-body-strong transition-[transform,background-color,border-color,color] transform-gpu",
          resolveTone(step.state, stepColor),
          isInteractive &&
            allowed &&
            "cursor-pointer hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          isInteractive && !allowed && "cursor-not-allowed opacity-60",
        );

        const stepNode = isInteractive ? (
          <button
            type="button"
            disabled={!allowed}
            aria-label={step.label}
            aria-current={step.state === "active" ? "true" : undefined}
            onClick={() => {
              if (allowed) onStepClick?.(step, index);
            }}
            className={circleClass}
          >
            {iconEl}
          </button>
        ) : (
          <span className={circleClass}>{iconEl}</span>
        );

        return (
          <li
            key={step.id}
            className={cn(
              "relative flex",
              isVertical
                ? showLabels
                  ? "w-full items-start gap-3"
                  : "flex-col items-center"
                : `${isLast ? "flex-none" : "flex-1"} flex-col @max-xl:basis-full @max-xl:flex-row @max-xl:items-center @max-xl:gap-3`,
            )}
            aria-current={step.state === "active" ? "step" : undefined}
          >
            <div
              className={cn(
                "flex items-center",
                isVertical
                  ? "flex-col"
                  : "w-full @max-xl:w-auto",
              )}
            >
              {renderStep ? renderStep(step, stepNode, index) : stepNode}
              {!isLast && (
                <span
                  className={cn(
                    isVertical
                      ? "my-2 min-h-8 w-1 flex-1 rounded-full"
                      : "mx-2 h-1 flex-1 rounded-full @max-xl:hidden",
                    finished ? colorTone[stepColor].connector : "bg-border",
                  )}
                />
              )}
            </div>
            {showLabels && (
              <div
                className={cn(
                  isVertical
                    ? "min-w-0 flex-1 pb-6 pt-1.5"
                    : "mt-4 w-36 pr-4 @max-xl:mt-0 @max-xl:w-auto @xl:pr-0",
                )}
              >
                <span className="text-style-body-strong text-color-foreground">
                  {step.label}
                </span>
                {step.timestamp && (
                  <time className="mt-1 block text-style-caption text-color-muted-foreground">
                    {step.timestamp}
                  </time>
                )}
                {step.helper && (
                  <span className="mt-1 block text-style-caption text-color-muted-foreground">
                    {step.helper}
                  </span>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export default StepLine;

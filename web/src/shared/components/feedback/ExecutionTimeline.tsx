import { cn } from "@/shared/lib/cn";
import {
  CheckCircle2,
  Circle,
  Loader2,
  MinusCircle,
  XCircle,
} from "lucide-react";

export type ExecutionStepState =
  | "pending"
  | "active"
  | "completed"
  | "failed"
  | "skipped";

export interface ExecutionTimelineStep {
  id: string;
  label: string;
  state: ExecutionStepState;
  timestamp?: string;
  detail?: string;
  reason?: string;
}

export interface ExecutionTimelineProps {
  steps: ExecutionTimelineStep[];
  className?: string;
}

function StepIcon({ state }: { state: ExecutionStepState }) {
  switch (state) {
    case "completed":
      return (
        <CheckCircle2
          className="h-4 w-4 shrink-0 text-color-success"
          aria-hidden="true"
        />
      );
    case "active":
      return (
        <Loader2
          className="h-4 w-4 shrink-0 animate-spin text-color-info"
          aria-hidden="true"
        />
      );
    case "failed":
      return (
        <XCircle
          className="h-4 w-4 shrink-0 text-color-danger"
          aria-hidden="true"
        />
      );
    case "skipped":
      return (
        <MinusCircle
          className="h-4 w-4 shrink-0 text-color-muted-foreground"
          aria-hidden="true"
        />
      );
    default:
      return (
        <Circle
          className="h-4 w-4 shrink-0 text-color-muted-foreground"
          aria-hidden="true"
        />
      );
  }
}

export function ExecutionTimeline({
  steps,
  className,
}: ExecutionTimelineProps) {
  if (steps.length === 0) return null;

  return (
    <ol className={cn("flex flex-col gap-group", className)}>
      {steps.map((step, index) => {
        const isLast = index === steps.length - 1;
        return (
          <li
            key={step.id}
            data-step-state={step.state}
            className="relative flex gap-group"
          >
            <div className="flex flex-col items-center">
              <div className="flex h-5 w-5 items-center justify-center">
                <StepIcon state={step.state} />
              </div>
              {!isLast && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "mt-1 w-0.5 flex-1",
                    step.state === "completed" ? "bg-success" : "bg-border",
                  )}
                />
              )}
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-tight pb-inline">
              <div className="flex flex-wrap items-baseline justify-between gap-inline">
                <span
                  className={cn(
                    "text-style-body-strong",
                    step.state === "failed"
                      ? "text-color-danger"
                      : step.state === "pending" || step.state === "skipped"
                        ? "text-color-muted-foreground"
                        : "text-color-foreground",
                  )}
                >
                  {step.label}
                </span>
                {step.timestamp && (
                  <span className="text-style-caption text-color-muted-foreground">
                    {step.timestamp}
                  </span>
                )}
              </div>
              {step.detail && (
                <p className="text-style-caption text-color-muted-foreground">
                  {step.detail}
                </p>
              )}
              {step.reason && (
                <p className="text-style-caption text-color-danger">
                  {step.reason}
                </p>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

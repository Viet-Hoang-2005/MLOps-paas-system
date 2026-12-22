import { useTrainingJobEvents } from "@/features/training/hooks/useTrainingJobsList";
import type {
  TrainingJobEvent,
  TrainingJobStatus,
} from "@/features/training/types";
import { Callout } from "@/shared/components/feedback/Callout";
import {
  ExecutionTimeline,
  type ExecutionTimelineStep,
} from "@/shared/components/feedback/ExecutionTimeline";
import { Loading } from "@/shared/components/feedback/Loading";
import { CollapsibleSection } from "@/shared/components/ui/CollapsibleSection";
import { formatDateTime } from "@/shared/i18n/formatters";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

const ACTIVE_STATUSES = new Set<TrainingJobStatus>([
  "pending",
  "queued",
  "uploading",
  "running",
  "cancelling",
]);

function mapEventsToTimelineSteps(
  events: TrainingJobEvent[],
  jobStatus: TrainingJobStatus,
  language: string,
): ExecutionTimelineStep[] {
  return events.map((event, index) => {
    const isLast = index === events.length - 1;
    const typeLower = event.event_type.toLowerCase();
    const isFailure =
      typeLower.includes("fail") ||
      typeLower.includes("error") ||
      (isLast && jobStatus === "failed");
    const isCancelled =
      typeLower.includes("cancel") || (isLast && jobStatus === "cancelled");
    const isActive = isLast && ACTIVE_STATUSES.has(jobStatus);

    return {
      id: event.id,
      label: event.event_type.replace(/[._]/g, " "),
      state: isFailure
        ? "failed"
        : isCancelled
          ? "skipped"
          : isActive
            ? "active"
            : "completed",
      timestamp: formatDateTime(event.created_at, language),
      detail: isFailure ? undefined : event.message || undefined,
      reason: isFailure ? event.message || undefined : undefined,
    };
  });
}

export function JobExecutionTimeline({
  jobId,
  status,
  errorMessage,
}: {
  jobId: string;
  status: TrainingJobStatus;
  errorMessage?: string;
}) {
  const { t, i18n } = useTranslation("training");
  const isActive = ACTIVE_STATUSES.has(status);

  const eventsQuery = useTrainingJobEvents(jobId, isActive);

  const steps = useMemo(
    () =>
      mapEventsToTimelineSteps(
        eventsQuery.data?.events ?? [],
        status,
        i18n.language,
      ),
    [eventsQuery.data?.events, i18n.language, status],
  );

  const defaultOpen =
    isActive || status === "failed" || status === "cancelled";

  return (
    <div className="flex flex-col gap-group">
      {(status === "pending" || status === "queued") && (
        <Callout
          variant="info"
          title={t("studio.coldStartTitle")}
          description={t("studio.coldStartDesc")}
        />
      )}

      <CollapsibleSection
        title={t("studio.executionTimelineTitle")}
        defaultOpen={defaultOpen}
      >
        <p className="mb-3 text-style-caption text-color-muted-foreground">
          {t("studio.executionTimelineDesc")}
        </p>
        {eventsQuery.isLoading ? (
          <Loading size="sm" text={t("statuses.loading", { ns: "common" })} />
        ) : steps.length === 0 ? (
          <p className="text-style-body text-color-muted-foreground">
            {errorMessage || t("studio.noTimelineEvents")}
          </p>
        ) : (
          <ExecutionTimeline steps={steps} />
        )}
      </CollapsibleSection>
    </div>
  );
}

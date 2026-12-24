import type { ModelVersion } from "@/features/versions/types";
import { chronologicalVersions } from "@/features/versions/versionState";
import {
  StepLine,
  type StepLineColor,
  type StepLineStep,
} from "@/shared/components/feedback/StepLine";
import { Badge } from "@/shared/components/ui/Badge";
import { formatDateTime } from "@/shared/i18n/formatters";
import * as Tooltip from "@radix-ui/react-tooltip";
import { useTranslation } from "react-i18next";

export function VersionLineage({
  versions,
  selectedId,
  runningId,
  projectStatus,
  onSelect,
  orientation = "vertical",
}: {
  versions: ModelVersion[];
  selectedId?: string;
  runningId?: string;
  projectStatus?: string;
  onSelect: (id: string) => void;
  orientation?: "vertical" | "horizontal";
}) {
  const { t, i18n } = useTranslation("versions");
  const isVertical = orientation === "vertical";
  const ordered = chronologicalVersions(versions);
  const byId = new Map(ordered.map((version) => [version.id, version]));

  const steps: StepLineStep[] = ordered.map((version) => {
    const isRunning = version.id === runningId;
    const isSelected = version.id === selectedId;
    const status = version.deletion_requested
      ? t("statuses.deleting", { ns: "common" })
      : isRunning
        ? t("workspace.running")
        : t("workspace.registered");
    const color: StepLineColor = version.deletion_requested
      ? "warning"
      : isRunning
        ? "success"
        : "primary";

    return {
      id: version.id,
      label: `v${version.version} - ${status}`,
      state: isSelected ? "active" : isRunning ? "completed" : "pending",
      color,
      content: (
        <>
          <span>{version.version}</span>
          <span className="sr-only">
            {`v${version.version}`} {status}
          </span>
        </>
      ),
    };
  });

  return (
    <Tooltip.Provider delayDuration={200}>
      <nav
        aria-label={t("workspace.lineage")}
        className={
          isVertical
            ? "relative flex flex-col items-center w-full flex-1 min-h-full py-2"
            : "overflow-x-auto rounded-surface border border-border bg-surface p-section"
        }
      >
        <StepLine
          steps={steps}
          orientation={orientation}
          showLabels={false}
          interactive
          ariaLabel={t("workspace.lineage")}
          onStepClick={(step) => onSelect(step.id)}
          className={isVertical ? "items-center" : "min-w-max gap-0"}
          renderStep={(step, node) => {
            const version = byId.get(step.id);
            if (!version) return node;
            const isRunning = version.id === runningId;
            const status = version.deletion_requested
              ? t("statuses.deleting", { ns: "common" })
              : isRunning
                ? t("workspace.running")
                : t("workspace.registered");
            return (
              <Tooltip.Root>
                <Tooltip.Trigger asChild>{node}</Tooltip.Trigger>
                <Tooltip.Portal>
                  <Tooltip.Content
                    side={isVertical ? "left" : "bottom"}
                    sideOffset={8}
                    className="flex flex-col z-50 rounded-surface border border-border bg-surface p-3 text-color-foreground shadow-overlay text-style-caption max-w-xs gap-tight"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <p className="font-semibold text-style-body">{`Version v${version.version}`}</p>
                      <Badge
                        variant={
                          version.deletion_requested
                            ? "warning"
                            : isRunning
                              ? "success"
                              : "neutral"
                        }
                      >
                        {version.deletion_requested || isRunning
                          ? status
                          : projectStatus || status}
                      </Badge>
                    </div>
                    <p className="text-color-muted-foreground text-style-caption">
                      {t("workspace.registeredAt")}:{" "}
                      {formatDateTime(version.registered_at, i18n.language)}
                    </p>
                    <Tooltip.Arrow className="fill-border" />
                  </Tooltip.Content>
                </Tooltip.Portal>
              </Tooltip.Root>
            );
          }}
        />
      </nav>
    </Tooltip.Provider>
  );
}

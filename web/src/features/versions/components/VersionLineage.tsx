import type { ModelVersion } from "@/features/versions/types";
import {
  buildVersionLineageGraph,
  type LineageEdge,
  type LineageNode,
  type LineageTone,
} from "@/features/versions/versionLineageLayout";
import {
  StepLine,
  type StepLineColor,
  type StepLineStep,
} from "@/shared/components/feedback/StepLine";
import { Badge } from "@/shared/components/ui/Badge";
import { formatDateTime } from "@/shared/i18n/formatters";
import { cn } from "@/shared/lib/cn";
import * as Tooltip from "@radix-ui/react-tooltip";
import { useTranslation } from "react-i18next";

const ROW_HEIGHT = 64;
const TOP_PADDING = 20;
const NODE_SIZE = 32;
const SINGLE_LANE_WIDTH = 56;
const TWO_LANE_WIDTH = 104;
const CANDIDATE_X = 26;
const MAIN_X_TWO_LANE = 78;
const MAIN_X_SINGLE_LANE = 28;

const BADGE_VARIANT_BY_TONE: Record<
  LineageTone,
  "neutral" | "info" | "success" | "warning" | "danger" | "primary"
> = {
  success: "success",
  primary: "primary",
  info: "info",
  warning: "warning",
  danger: "danger",
  neutral: "neutral",
};

const NODE_RING_BY_TONE: Record<LineageTone, string> = {
  success:
    "border-success bg-success-subtle text-color-success hover:bg-success/20",
  primary:
    "border-primary bg-primary-subtle text-color-primary hover:bg-primary/20",
  info: "border-info bg-info-subtle text-color-info hover:bg-info/20",
  warning:
    "border-warning bg-warning-subtle text-color-warning hover:bg-warning/20",
  danger:
    "border-danger bg-danger-subtle text-color-danger hover:bg-danger/20",
  neutral:
    "border-border bg-surface text-color-foreground hover:border-primary",
};

const EDGE_STROKE_BY_TONE: Record<LineageTone, string> = {
  success: "stroke-success",
  primary: "stroke-primary",
  info: "stroke-info",
  warning: "stroke-warning",
  danger: "stroke-danger",
  neutral: "stroke-border",
};

function laneX(lane: "main" | "candidate", hasBranches: boolean): number {
  if (!hasBranches) return MAIN_X_SINGLE_LANE;
  return lane === "candidate" ? CANDIDATE_X : MAIN_X_TWO_LANE;
}

function rowY(rowIndex: number): number {
  return TOP_PADDING + rowIndex * ROW_HEIGHT + NODE_SIZE / 2;
}

function buildEdgePath(edge: LineageEdge, hasBranches: boolean): string {
  const x1 = laneX(edge.fromLane, hasBranches);
  const y1 = rowY(edge.fromRow);
  const x2 = laneX(edge.toLane, hasBranches);
  const y2 = rowY(edge.toRow);
  if (x1 === x2) {
    return `M ${x1} ${y1} L ${x2} ${y2}`;
  }
  const midY = y1 + (y2 - y1) * 0.5;
  return `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
}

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
  const graph = buildVersionLineageGraph(versions, runningId);

  const nodeStatusLabel = (node: LineageNode): string => {
    if (node.kind === "deleting") {
      return t("statuses.deleting", { ns: "common" });
    }
    if (node.kind === "running") {
      return t("workspace.running");
    }
    if (node.kind === "ct_candidate_promoted") {
      return t("lineage.promoted");
    }
    if (node.kind === "ct_candidate_active") {
      return t("lineage.candidateActive");
    }
    if (node.kind === "ct_candidate_failed") {
      return t("lineage.candidateFailed");
    }
    if (node.kind === "ct_candidate_held") {
      return t("lineage.candidateHeld");
    }
    return t("workspace.registered");
  };

  if (!isVertical || !graph.hasCtLineage) {
    const byId = new Map(graph.nodes.map((n) => [n.version.id, n]));
    const steps: StepLineStep[] = graph.nodes.map((node) => {
      const { version, isRunning } = node;
      const isSelected = version.id === selectedId;
      const status = nodeStatusLabel(node);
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
            renderStep={(step, stepNode) => {
              const node = byId.get(step.id);
              if (!node) return stepNode;
              const { version, isRunning } = node;
              const status = nodeStatusLabel(node);
              return (
                <Tooltip.Root>
                  <Tooltip.Trigger asChild>{stepNode}</Tooltip.Trigger>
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

  const width = graph.hasBranches ? TWO_LANE_WIDTH : SINGLE_LANE_WIDTH;
  const height =
    TOP_PADDING * 2 +
    Math.max(graph.nodes.length - 1, 0) * ROW_HEIGHT +
    NODE_SIZE;

  const renderEdgeTooltip = (edge: LineageEdge) => {
    const ct = edge.ctLineage;
    if (!ct) return null;
    const isPromoted = edge.kind === "ct_promoted";
    const gateLabel = ct.gate_status
      ? t(`lineage.gate.${ct.gate_status}`, { defaultValue: ct.gate_status })
      : t("lineage.gate.pending");
    return (
      <Tooltip.Content
        side="left"
        sideOffset={8}
        className="flex flex-col z-50 rounded-surface border border-border bg-surface p-3 text-color-foreground shadow-overlay text-style-caption max-w-xs gap-tight"
      >
        <div className="flex items-center justify-between gap-3">
          <p className="font-semibold text-style-body">
            {isPromoted
              ? t("lineage.edgePromotedTitle", {
                  parent: ct.parent_version,
                  version: edge.targetVersion.version,
                })
              : t("lineage.edgeBranchTitle", {
                  parent: ct.parent_version,
                  version: edge.targetVersion.version,
                })}
          </p>
          <Badge variant={BADGE_VARIANT_BY_TONE[edge.tone]}>
            {t(`lineage.runStates.${ct.run_state}`, {
              defaultValue: ct.run_state.replace(/_/g, " "),
            })}
          </Badge>
        </div>
        <p className="text-color-muted-foreground">
          {t("lineage.runLabel")}: {ct.run_display_name}
        </p>
        <p className="text-color-muted-foreground">
          {t("lineage.gateLabel")}: {gateLabel}
        </p>
        <Tooltip.Arrow className="fill-border" />
      </Tooltip.Content>
    );
  };

  return (
    <Tooltip.Provider delayDuration={200}>
      <nav
        aria-label={t("workspace.lineage")}
        className="relative flex w-full flex-1 flex-col items-center py-2"
      >
        {graph.hasBranches && (
          <div className="mb-1 flex w-full items-center justify-between px-1 text-style-micro font-medium text-color-muted-foreground">
            <span>{t("lineage.candidateLane")}</span>
            <span>{t("lineage.mainLane")}</span>
          </div>
        )}
        <div
          className="relative shrink-0"
          style={{ width: `${width}px`, height: `${height}px` }}
        >
          <svg
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            className="absolute inset-0 overflow-visible"
            aria-hidden="true"
          >
            {graph.edges.map((edge) => {
              const d = buildEdgePath(edge, graph.hasBranches);
              const strokeClass = EDGE_STROKE_BY_TONE[edge.tone];
              const pathEl = (
                <path
                  d={d}
                  fill="none"
                  className={cn(
                    "transition-colors",
                    strokeClass,
                    edge.kind === "ct_promoted" ? "stroke-[2.5]" : "stroke-2",
                  )}
                  strokeDasharray={edge.dashed ? "4 3" : undefined}
                  strokeLinecap="round"
                />
              );

              if (!edge.ctLineage) {
                return <g key={edge.id}>{pathEl}</g>;
              }

              return (
                <Tooltip.Root key={edge.id}>
                  <Tooltip.Trigger asChild>
                    <g className="cursor-pointer">
                      {pathEl}
                      <path
                        d={d}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={14}
                        pointerEvents="stroke"
                      />
                    </g>
                  </Tooltip.Trigger>
                  <Tooltip.Portal>{renderEdgeTooltip(edge)}</Tooltip.Portal>
                </Tooltip.Root>
              );
            })}
          </svg>

          {graph.nodes.map((node) => {
            const { version, isRunning, ctLineage } = node;
            const isSelected = version.id === selectedId;
            const status = nodeStatusLabel(node);
            const x = laneX(node.lane, graph.hasBranches);
            const y = rowY(node.rowIndex);

            return (
              <Tooltip.Root key={version.id}>
                <Tooltip.Trigger asChild>
                  <button
                    type="button"
                    aria-current={isSelected ? "true" : undefined}
                    aria-label={`v${version.version} - ${status}`}
                    onClick={() => onSelect(version.id)}
                    style={{
                      left: `${x - NODE_SIZE / 2}px`,
                      top: `${y - NODE_SIZE / 2}px`,
                      width: `${NODE_SIZE}px`,
                      height: `${NODE_SIZE}px`,
                    }}
                    className={cn(
                      "absolute flex items-center justify-center rounded-full border-2 text-style-caption-strong font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      NODE_RING_BY_TONE[node.tone],
                      isSelected &&
                        "ring-2 ring-ring ring-offset-2 ring-offset-surface scale-105",
                    )}
                  >
                    <span>{version.version}</span>
                    <span className="sr-only">
                      {`v${version.version}`} {status}
                    </span>
                  </button>
                </Tooltip.Trigger>
                <Tooltip.Portal>
                  <Tooltip.Content
                    side="left"
                    sideOffset={8}
                    className="flex flex-col z-50 rounded-surface border border-border bg-surface p-3 text-color-foreground shadow-overlay text-style-caption max-w-xs gap-tight"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <p className="font-semibold text-style-body">{`Version v${version.version}`}</p>
                      <Badge variant={BADGE_VARIANT_BY_TONE[node.tone]}>
                        {version.deletion_requested || isRunning || ctLineage
                          ? status
                          : projectStatus || status}
                      </Badge>
                    </div>
                    {ctLineage && (
                      <>
                        <p className="text-color-muted-foreground">
                          {ctLineage.run_state === "applied"
                            ? t("lineage.promotedFrom", {
                                parent: ctLineage.parent_version,
                              })
                            : t("lineage.candidateFrom", {
                                parent: ctLineage.parent_version,
                              })}
                        </p>
                        {ctLineage.gate_status && (
                          <p className="text-color-muted-foreground">
                            {t("lineage.gateLabel")}:{" "}
                            {t(`lineage.gate.${ctLineage.gate_status}`, {
                              defaultValue: ctLineage.gate_status,
                            })}
                          </p>
                        )}
                      </>
                    )}
                    <p className="text-color-muted-foreground text-style-caption">
                      {t("workspace.registeredAt")}:{" "}
                      {formatDateTime(version.registered_at, i18n.language)}
                    </p>
                    <Tooltip.Arrow className="fill-border" />
                  </Tooltip.Content>
                </Tooltip.Portal>
              </Tooltip.Root>
            );
          })}
        </div>
      </nav>
    </Tooltip.Provider>
  );
}

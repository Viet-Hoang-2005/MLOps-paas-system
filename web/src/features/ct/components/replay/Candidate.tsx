import { useRef, useState } from "react";
import { BrainCircuit, Box, GitBranch, ShieldCheck } from "lucide-react";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import {
  CtStatusBadge,
} from "@/features/ct/components/CtContent";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import type { CtStatus } from "@/features/ct/status";
import type { StepName } from "@/features/ct/types";
import { InfoItem } from "@/shared/components/data-display/InfoItem";
import { Table } from "@/shared/components/data-display/Table";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import {
  ProgressLine,
  type ProgressLineState,
} from "@/shared/components/feedback/ProgressLine";
import { Title } from "@/shared/components/layout/Title";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card, CardContent, CardHeader } from "@/shared/components/ui/Card";
import type { CandidateAction, CandidateView } from "@/features/ct/workspaceTypes";

const pipelineStages: {
  id: string;
  labelKey: string;
  icon: typeof Box;
  steps: StepName[];
}[] = [
  {
    id: "training",
    labelKey: "p4.stages.training",
    icon: BrainCircuit,
    steps: ["snapshot", "training"],
  },
  {
    id: "build",
    labelKey: "p4.stages.build",
    icon: Box,
    steps: ["build", "staging"],
  },
  {
    id: "gate",
    labelKey: "p4.stages.gate",
    icon: ShieldCheck,
    steps: ["gate"],
  },
  {
    id: "deployment",
    labelKey: "p4.stages.deployment",
    icon: GitBranch,
    steps: ["update", "verify_runtime"],
  },
];

const toProgressState: Partial<Record<CtStatus, ProgressLineState>> = {
  dispatched: "active",
  running: "active",
  verifying_cutover: "active",
  succeeded: "completed",
  pass: "completed",
  applied: "completed",
  skipped: "skipped",
  hold: "skipped",
  failed: "failed",
  fail: "failed",
  error: "failed",
  rolled_back: "failed",
  cancelled: "cancelled",
};

export function Candidate({
  run,
  champion,
  submit,
  busy = false,
}: {
  run: CandidateView;
  champion?: { id: string; name: string };
  submit?: (action: CandidateAction) => void;
  busy?: boolean;
}) {
  const { t, date } = useCtFormatters();
  const heading = useRef<HTMLHeadingElement>(null);
  const actions: CandidateAction[] = [];
  if (run.can_approve) actions.push("approve");
  if (run.can_reject) actions.push("reject");
  if (run.can_rollback) actions.push("rollback");
  const [confirmation, setConfirmation] = useState<{
    action: CandidateAction;
    champion: { id: string; name: string };
  }>();
  const confirmationCurrent =
    confirmation &&
    !busy &&
    champion?.id === confirmation.champion.id &&
    actions.includes(confirmation.action);
  const trigger = useRef<HTMLButtonElement>(null);

  const stages = run.steps.baseline
    ? [
        ...pipelineStages.slice(0, 3),
        {
          id: "baseline",
          labelKey: "step.baseline",
          icon: ShieldCheck,
          steps: ["baseline"] as StepName[],
        },
        ...pipelineStages.slice(3),
      ]
    : pipelineStages;
  const progressSteps = stages.map((stage) => {
    const attempt = stage.steps.map((step) => run.steps[step]).findLast(Boolean);
    const status: CtStatus | undefined =
      stage.id === "gate" && run.gate
        ? run.gate.status
        : stage.id === "deployment" &&
            (run.state === "rolled_back" || run.state === "verifying_cutover")
          ? run.state
          : attempt;
    return {
      id: stage.id,
      label: t(stage.labelKey),
      icon: stage.icon,
      state: (status ? toProgressState[status] : undefined) ?? "pending",
      helper: status ? t(`status.${status}`, { defaultValue: status }) : undefined,
    };
  });

  return (
    <Card as="section" className="min-w-0">
      <CardHeader className="border-b border-border pb-4">
        <Title
          title={
            <span
              className="flex flex-wrap items-center gap-inline"
              aria-live="polite"
            >
              <span ref={heading} tabIndex={-1} className="outline-none">
                {run.display_name || t("p4.candidate")}
              </span>
              <ResourceId value={run.id} maxLength={8} />
              <CtStatusBadge status={run.state} />
            </span>
          }
        />
      </CardHeader>
      <CardContent className="flex flex-col min-w-0 gap-section">
        <ProgressLine
          steps={progressSteps}
          className="@container min-w-0 flex-wrap gap-y-3"
        />
        <div className="grid grid-cols-1 gap-section sm:grid-cols-2 lg:grid-cols-3">
          <InfoItem label={t("fields.candidate")}>
            <ResourceId value={run.candidate_version_id} />
          </InfoItem>
          {champion && (
            <InfoItem label={t("fields.champion")} value={champion.name} />
          )}
          {run.training_job_id && (
            <InfoItem label={t("runs.job")}>
              <span className="flex flex-wrap items-center gap-1.5">
                {run.training_job_display_name && (
                  <span className="text-style-body-strong text-color-foreground">
                    {run.training_job_display_name}
                  </span>
                )}
                <ResourceId value={run.training_job_id} maxLength={8} />
              </span>
            </InfoItem>
          )}
          {run.build_id && (
            <InfoItem label={t("runs.build")}>
              <span className="flex flex-wrap items-center gap-1.5">
                {run.build_display_name && (
                  <span className="text-style-body-strong text-color-foreground">
                    {run.build_display_name}
                  </span>
                )}
                <ResourceId value={run.build_id} maxLength={8} />
              </span>
            </InfoItem>
          )}
        </div>
        {run.reason && (
          <p className="wrap-anywhere text-style-body text-color-foreground">
            {t(`reasons.${run.reason}`, { defaultValue: run.reason })}
          </p>
        )}
        <GateResults gate={run.gate} />
        {(run.deployment_id || run.cutover_at || run.steps.update) && (
          <div className="grid grid-cols-1 gap-section sm:grid-cols-2 lg:grid-cols-4">
            <InfoItem label={t("p4.stages.deployment")}>
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                {run.deployment_display_name && (
                  <span className="text-style-body-strong text-color-foreground">
                    {run.deployment_display_name}
                  </span>
                )}
                <ResourceId value={run.deployment_id} />
                {run.steps.update && (
                  <CtStatusBadge status={run.steps.update} />
                )}
              </span>
            </InfoItem>
            <InfoItem label={t("p4.readiness")}>
              {run.steps.verify_runtime ? (
                <CtStatusBadge status={run.steps.verify_runtime} />
              ) : (
                t("p4.report.unmeasured")
              )}
            </InfoItem>
            <InfoItem label={t("p4.rollback")}>
              {run.state === "rolled_back" ? (
                <CtStatusBadge status="rolled_back" />
              ) : (
                t("p4.noRollback")
              )}
            </InfoItem>
            <InfoItem label={t("runs.cutoverAt")} value={date(run.cutover_at)} />
          </div>
        )}
      {champion && submit && actions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {actions.map((action) => (
            <Button
              key={action}
              data-testid={`candidate-${action}`}
              variant={action === "approve" ? "primary" : "danger-outline"}
              loading={busy}
              disabled={busy}
              onClick={(event) => {
                trigger.current = event.currentTarget;
                setConfirmation({ action, champion });
              }}
            >
              {t(`p4.${action}`)}
            </Button>
          ))}
        </div>
      )}
      {confirmation && submit && (
        <ConfirmDialog
          open
          title={t(`p4.${confirmation.action}`)}
          confirmText={
            confirmationCurrent
              ? t(`p4.${confirmation.action}`)
              : t("common:actions.close")
          }
          description={
            <span className="wrap-anywhere">
              {confirmationCurrent
                ? t(
                    confirmation.action === "approve"
                      ? "p4.confirmApprove"
                      : confirmation.action === "rollback"
                        ? run.rollback_mode === "redeploy"
                          ? "p4.confirmRollbackRedeploy"
                          : "p4.confirmRollbackInstant"
                        : "p4.confirmReject",
                    {
                      champion: confirmation.champion.name,
                      previous:
                        run.previous_version ?? run.previous_version_id ?? "",
                    },
                  )
                : t("p4.confirmationChanged")}
            </span>
          }
          tone={
            confirmation.action === "reject" ||
            confirmation.action === "rollback"
              ? "danger"
              : "default"
          }
          onCancel={() => {
            setConfirmation(undefined);
            requestAnimationFrame(() =>
              (trigger.current?.isConnected
                ? trigger.current
                : heading.current
              )?.focus(),
            );
          }}
          onConfirm={() => {
            setConfirmation(undefined);
            requestAnimationFrame(() => heading.current?.focus());
            if (confirmationCurrent) submit(confirmation.action);
          }}
        />
      )}
      </CardContent>
    </Card>
  );
}

function GateResults({ gate }: { gate: CandidateView["gate"] }) {
  const { t, number } = useCtFormatters();
  if (!gate)
    return (
      <p className="text-style-body text-color-muted-foreground">
        {t("runs.noGate")}
      </p>
    );
  const before = gate.historical.champion;
  const after = gate.historical.candidate;
  const difference = (first?: number | null, second?: number | null) =>
    first == null || second == null ? null : first - second;
  const comparisons: {
    metric: string;
    observed: number | null;
    threshold: number | undefined;
    direction: "min" | "max";
  }[] = [
    {
      metric: "minimum_primary_improvement",
      observed: gate.delta,
      threshold: gate.limits.minimum_primary_improvement,
      direction: "min",
    },
    {
      metric: "historical_max_primary_loss",
      observed: difference(before?.primary, after?.primary),
      threshold: gate.limits.historical_max_primary_loss,
      direction: "max",
    },
    {
      metric: "historical_max_recall_loss",
      observed: difference(before?.recall, after?.recall),
      threshold: gate.limits.historical_max_recall_loss,
      direction: "max",
    },
    {
      metric: "historical_max_brier_increase",
      observed: difference(after?.brier, before?.brier),
      threshold: gate.limits.historical_max_brier_increase,
      direction: "max",
    },
  ];
  return (
    <div className="flex flex-col min-w-0 gap-group">
      {gate.reason && (
        <p className="wrap-anywhere text-style-body text-color-foreground">
          {t(`reasons.${gate.reason}`, { defaultValue: gate.reason })}
        </p>
      )}
      <div className="grid grid-cols-1 gap-section sm:grid-cols-3">
        <InfoItem
          label={t("runs.metric")}
          value={t(`self.options.${gate.metric}`, { defaultValue: gate.metric })}
        />
        <InfoItem
          label={t("fields.candidate")}
          value={number(gate.candidate)}
          valueClassName="font-mono tabular-nums"
        />
        <InfoItem
          label={t("fields.champion")}
          value={number(gate.champion)}
          valueClassName="font-mono tabular-nums"
        />
      </div>
      <Table
        data={comparisons}
        getRowId={(row) => row.metric}
        columns={[
          {
            header: t("runs.metric"),
            accessorFn: (row) => t(`self.params.gate_${row.metric}.name`),
          },
          {
            header: t("p4.observed"),
            accessorFn: (row) => number(row.observed),
          },
          {
            header: t("p4.threshold"),
            accessorFn: (row) =>
              row.threshold == null
                ? "—"
                : `${row.direction === "min" ? "≥" : "≤"} ${number(row.threshold)}`,
          },
          {
            id: "verdict",
            header: t("ui.gateVerdict"),
            cell: ({ row: { original } }) => {
              if (original.observed == null || original.threshold == null)
                return "—";
              const passed =
                original.direction === "min"
                  ? original.observed >= original.threshold
                  : original.observed <= original.threshold;
              return (
                <Badge variant={passed ? "success" : "danger"}>
                  {t(passed ? "ui.gatePass" : "ui.gateFail")}
                </Badge>
              );
            },
          },
        ]}
      />
    </div>
  );
}

import { useRef, useState, type ReactNode } from "react";
import {
  CtId,
  CtMetadata,
  CtStatusBadge,
} from "@/features/ct/components/CtContent";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import type { StepName } from "@/features/ct/types";
import { Table } from "@/shared/components/data-display/Table";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Button } from "@/shared/components/ui/Button";
import type { CandidateAction, CandidateView } from "./types";

const stages: Record<string, StepName[]> = {
  training: ["snapshot", "training"],
  build: ["build", "staging"],
  gate: ["gate"],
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
  return (
    <section className="min-w-0 space-y-4 border-t border-border pt-5">
      <div className="flex flex-wrap items-center gap-2" aria-live="polite">
        <h3 tabIndex={-1} ref={heading} className="text-style-heading">
          {t("p4.candidate")}
        </h3>
        <CtStatusBadge status={run.state} />
      </div>
      <CtMetadata
        fields={[
          ...Object.entries(stages).map(
            ([stage, steps]): [string, ReactNode] => {
              const attempt = steps
                .map((step) => run.steps[step])
                .findLast(Boolean);
              const status =
                stage === "gate" && run.gate ? run.gate.status : attempt;
              return [
                t(`p4.stages.${stage}`),
                status ? <CtStatusBadge status={status} /> : "—",
              ];
            },
          ),
          [t("fields.candidate"), <CtId value={run.candidate_version_id} />],
          ...(champion
            ? [[t("fields.champion"), champion.name] as [string, ReactNode]]
            : []),
        ]}
      />
      {run.reason && (
        <p className="wrap-anywhere text-style-body">
          {t(`reasons.${run.reason}`, { defaultValue: run.reason })}
        </p>
      )}
      <GateResults gate={run.gate} />
      {(run.deployment_id || run.cutover_at || run.steps.update) && (
        <CtMetadata
          fields={[
            [
              t("p4.stages.deployment"),
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                <CtId value={run.deployment_id} />
                {run.steps.update && (
                  <CtStatusBadge status={run.steps.update} />
                )}
              </span>,
            ],
            [
              t("p4.readiness"),
              run.steps.verify_runtime ? (
                <CtStatusBadge status={run.steps.verify_runtime} />
              ) : (
                t("p4.report.unmeasured")
              ),
            ],
            [
              t("p4.rollback"),
              run.state === "rolled_back" ? (
                <CtStatusBadge status="rolled_back" />
              ) : (
                t("p4.noRollback")
              ),
            ],
            [t("runs.cutoverAt"), date(run.cutover_at)],
          ]}
        />
      )}
      {champion && submit && actions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {actions.map((action) => (
            <Button
              key={action}
              data-testid={`candidate-${action}`}
              variant={action === "approve" ? "primary" : "danger-outline"}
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
    </section>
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
  const comparisons = [
    {
      metric: "minimum_primary_improvement",
      observed: gate.delta,
      threshold: gate.limits.minimum_primary_improvement,
    },
    {
      metric: "historical_max_primary_loss",
      observed: difference(before?.primary, after?.primary),
      threshold: gate.limits.historical_max_primary_loss,
    },
    {
      metric: "historical_max_recall_loss",
      observed: difference(before?.recall, after?.recall),
      threshold: gate.limits.historical_max_recall_loss,
    },
    {
      metric: "historical_max_brier_increase",
      observed: difference(after?.brier, before?.brier),
      threshold: gate.limits.historical_max_brier_increase,
    },
  ];
  return (
    <div className="min-w-0 space-y-3">
      {gate.reason && (
        <p className="wrap-anywhere text-style-body">
          {t(`reasons.${gate.reason}`, { defaultValue: gate.reason })}
        </p>
      )}
      <CtMetadata
        fields={[
          [
            t("runs.metric"),
            t(`self.options.${gate.metric}`, { defaultValue: gate.metric }),
          ],
          [t("fields.candidate"), number(gate.candidate)],
          [t("fields.champion"), number(gate.champion)],
        ]}
      />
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
            accessorFn: (row) => number(row.threshold),
          },
        ]}
      />
    </div>
  );
}

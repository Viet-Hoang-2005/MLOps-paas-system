import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { BrainCircuit, Box, GitBranch, ShieldCheck } from "lucide-react";
import { ctApi } from "@/features/ct/api/ctApi";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import {
  useMaintenanceRun,
  useMaintenanceRuns,
  usePreviousDeployment,
  useRunTrainingJob,
} from "@/features/ct/hooks/useCtQueries";
import { activeRun, ctStatusTone, type CtStatus } from "@/features/ct/status";
import type {
  MaintenanceRun,
  MaintenanceRunDetail,
  MaintenanceStep,
  StepName,
} from "@/features/ct/types";
import { routes } from "@/app/router/paths";
import {
  buildDeploymentPath,
  runDeploymentPath,
} from "@/features/deployments/navigation";
import { Callout } from "@/shared/components/feedback/Callout";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Button } from "@/shared/components/ui/Button";
import { Card, CardContent, CardHeader } from "@/shared/components/ui/Card";
import { CollapsibleSection } from "@/shared/components/ui/CollapsibleSection";
import { Divider } from "@/shared/components/ui/Divider";
import { getApiErrorMessage } from "@/shared/api/errors";
import { toast } from "@/shared/lib/toastStore";
import {
  ProgressLine,
  type ProgressLineState,
} from "@/shared/components/feedback/ProgressLine";
import { EditableResourceName } from "@/shared/components/data-display/EditableResourceName";
import { InfoItem } from "@/shared/components/data-display/InfoItem";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { Table } from "@/shared/components/data-display/Table";
import { Title } from "@/shared/components/layout/Title";
import { defaultDisplayName } from "@/shared/lib/resourceName";
import {
  CtContent,
  CtDetailLink,
  WindowLink,
  CtList,
  CtStatusBadge,
  type CtListRoute,
} from "./CtContent";

const stages: { id: string; icon: typeof Box; steps: StepName[] }[] = [
  { id: "training", icon: BrainCircuit, steps: ["snapshot", "training"] },
  { id: "build", icon: Box, steps: ["build", "staging"] },
  { id: "gate", icon: ShieldCheck, steps: ["gate", "baseline"] },
  { id: "cutover", icon: GitBranch, steps: ["update", "verify_runtime"] },
];

const progressState: Partial<Record<CtStatus, ProgressLineState>> = {
  dispatched: "active",
  running: "active",
  succeeded: "completed",
  pass: "completed",
  skipped: "skipped",
  failed: "failed",
  cancelled: "cancelled",
  hold: "skipped",
  unknown: "skipped",
  fail: "failed",
  error: "failed",
  rolled_back: "failed",
  verifying_cutover: "active",
};

export function MaintenanceRuns({
  projectId,
  ...route
}: CtListRoute & { projectId: string }) {
  const { t, date } = useCtFormatters();
  const client = useQueryClient();
  const query = useMaintenanceRuns(projectId, route.page, route.episode);
  const columns: ColumnDef<MaintenanceRun>[] = [
    {
      id: "name",
      header: t("fields.name"),
      cell: ({ row: { original } }) => (
        <EditableResourceName
          mode="popover"
          name={
            original.display_name ||
            defaultDisplayName("maintenance", original.id)
          }
          isDefaultName={original.is_default_name ?? !original.display_name}
          to={route.detailLink(original.id)}
          onSave={async (nextName) => {
            await ctApi.renameMaintenanceRun(projectId, original.id, nextName);
            await client.invalidateQueries({
              queryKey: ctQueryKeys.project(projectId),
            });
            toast.success(t("fields.runNameUpdated"));
          }}
        />
      ),
    },
    {
      id: "id",
      header: t("fields.id"),
      cell: ({ row: { original } }) => (
        <ResourceId value={original.id} maxLength={8} />
      ),
    },
    {
      id: "run",
      header: t("runs.created"),
      cell: ({ row: { original } }) => (
        <CtDetailLink to={route.detailLink(original.id)} id={original.id}>
          {date(original.created_at)}
        </CtDetailLink>
      ),
    },
    {
      id: "state",
      header: t("fields.status"),
      cell: ({ row }) => <CtStatusBadge status={row.original.state} />,
    },
    {
      id: "completed",
      header: t("runs.completed"),
      cell: ({ row }) => date(row.original.completed_at),
    },
    {
      id: "cutover",
      header: t("runs.cutoverAt"),
      cell: ({ row }) => date(row.original.cutover_at),
    },
  ];
  return (
    <CtList
      {...route}
      query={query}
      columns={columns}
      emptyTitle={t("runs.emptyTitle")}
      emptyDescription={t("runs.emptyDescription")}
    />
  );
}

export function MaintenanceRunDetails({
  projectId,
  id,
}: {
  projectId: string;
  id: string;
}) {
  const query = useMaintenanceRun(projectId, id);
  return (
    <CtContent query={query}>
      {(run) => <RunDetails projectId={projectId} run={run} />}
    </CtContent>
  );
}

function RunDetails({
  projectId,
  run,
}: {
  projectId: string;
  run: MaintenanceRunDetail;
}) {
  const { t, date, number } = useCtFormatters();
  const client = useQueryClient();
  const [actionBusy, setActionBusy] = useState(false);
  const [confirmAction, setConfirmAction] = useState<
    "approve" | "reject" | "rollback" | null
  >(null);
  const liveActions: ("approve" | "reject" | "rollback")[] = [];
  if (run.can_approve) liveActions.push("approve");
  if (run.can_reject) liveActions.push("reject");
  if (run.can_rollback) liveActions.push("rollback");

  async function executeAction(action: "approve" | "reject" | "rollback") {
    setActionBusy(true);
    try {
      await ctApi.runCommand(projectId, run.id, action);
      toast.success(t(`p4.${action}`));
      setConfirmAction(null);
      await client.invalidateQueries({
        queryKey: ctQueryKeys.project(projectId),
      });
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, t("self.error")));
    } finally {
      setActionBusy(false);
    }
  }
  const job = useRunTrainingJob(run.training_job_id);
  const previous = usePreviousDeployment(run.previous_deployment_id);
  const { gate } = run;
  const reason = (code: string) => {
    if (code === "gate_passed") return t("runs.gatePassed");
    if (code === "minimum_primary_improvement" && gate?.margin != null)
      return t("runs.insufficientImprovement", { margin: number(gate.margin) });
    return t(`reasons.${code}`, { defaultValue: code });
  };
  const columns: ColumnDef<MaintenanceStep>[] = [
    {
      id: "step",
      header: t("runs.step"),
      cell: ({ row }) => t(`step.${row.original.step}`),
    },
    {
      id: "attempt",
      header: t("runs.attempt"),
      cell: ({ row }) => number(row.original.attempt_number),
    },
    {
      id: "status",
      header: t("fields.status"),
      cell: ({ row }) => <CtStatusBadge status={row.original.status} />,
    },
    {
      id: "started",
      header: t("runs.started"),
      cell: ({ row }) => date(row.original.started_at),
    },
    {
      id: "completed",
      header: t("runs.completed"),
      cell: ({ row }) => date(row.original.completed_at),
    },
  ];

  const active = activeRun(run);
  const progress = stages.map(({ id, icon, steps }) => {
    const attempt = run.steps.findLast((attempt) =>
      steps.includes(attempt.step),
    );
    let status: CtStatus = attempt?.status ?? (active ? "pending" : "skipped");
    if (
      id === "gate" &&
      gate &&
      ["fail", "hold", "error"].includes(gate.status)
    ) {
      status = gate.status;
    } else if (
      id === "cutover" &&
      (run.state === "verifying_cutover" || run.state === "rolled_back")
    ) {
      status = run.state;
    } else if (!active && (status === "running" || status === "dispatched")) {
      status = run.state === "failed" ? "failed" : "unknown";
    }
    let timestamp = attempt?.completed_at ?? attempt?.started_at;
    if (id === "gate" && gate?.status === "pass" && status === "succeeded") {
      status = "pass";
      timestamp = run.steps.findLast(
        (step) => step.step === "gate",
      )?.completed_at;
    }
    if (
      id === "cutover" &&
      run.cutover_at &&
      (run.state === "applied" || run.state === "verifying_cutover")
    )
      timestamp = run.cutover_at;
    return {
      id,
      label: t(`stage.${id}`),
      icon,
      state: progressState[status] ?? "pending",
      helper: t(`status.${status}`),
      timestamp: timestamp ? date(timestamp) : undefined,
    };
  });

  return (
    <>
      <Card>
        <CardHeader className="border-b border-border pb-4">
          <Title
            title={
              <span className="flex flex-wrap items-center gap-inline">
                <EditableResourceName
                  name={
                    run.display_name ||
                    defaultDisplayName("maintenance", run.id)
                  }
                  isDefaultName={run.is_default_name ?? !run.display_name}
                  onSave={async (nextName) => {
                    await ctApi.renameMaintenanceRun(
                      projectId,
                      run.id,
                      nextName,
                    );
                    await client.invalidateQueries({
                      queryKey: ctQueryKeys.project(projectId),
                    });
                    toast.success(t("fields.runNameUpdated"));
                  }}
                />
                <ResourceId value={run.id} maxLength={8} />
                <CtStatusBadge status={run.state} />
              </span>
            }
          />
        </CardHeader>
        <CardContent className="flex flex-col gap-section">
          {run.reason && (
            <Callout
              variant={ctStatusTone[run.state] ?? "neutral"}
              descriptionClassName="wrap-anywhere"
              description={reason(run.reason)}
            />
          )}
          {gate?.status === "pass" &&
            run.state !== "applied" &&
            run.state !== "verifying_cutover" &&
            run.state !== "rolled_back" && (
              <Callout
                variant="info"
                title={t("runs.gatePassedNotServingTitle")}
                description={t("runs.gatePassedNotServingDesc")}
              />
            )}
          <ProgressLine
            steps={progress}
            className="@container min-w-0 flex-wrap gap-y-3"
          />
          <div className="grid grid-cols-1 gap-section sm:grid-cols-2 lg:grid-cols-3">
            <InfoItem label={t("runs.created")} value={date(run.created_at)} />
            <InfoItem
              label={t("runs.cutoverAt")}
              value={date(run.cutover_at)}
            />
            <InfoItem
              label={t("runs.completed")}
              value={date(run.completed_at)}
            />
            {run.cutover_mode && (
              <InfoItem
                label={t("self.params.cutover_mode.name")}
                value={t(`self.options.${run.cutover_mode}`, {
                  defaultValue: run.cutover_mode,
                })}
              />
            )}
          </div>
          {liveActions.length > 0 && (
            <>
              <Divider />
              <div className="flex flex-wrap gap-2">
                {liveActions.map((action) => (
                  <Button
                    key={action}
                    variant={
                      action === "approve" ? "primary" : "danger-outline"
                    }
                    disabled={actionBusy}
                    onClick={() => setConfirmAction(action)}
                  >
                    {t(`p4.${action}`)}
                  </Button>
                ))}
              </div>
            </>
          )}
          {confirmAction && (
            <ConfirmDialog
              open
              title={t(`p4.${confirmAction}`)}
              confirmText={t(`p4.${confirmAction}`)}
              description={t(
                confirmAction === "approve"
                  ? "liveCt.confirmApprove"
                  : confirmAction === "rollback"
                    ? run.rollback_mode === "redeploy"
                      ? "p4.confirmRollbackRedeploy"
                      : "p4.confirmRollbackInstant"
                    : "liveCt.confirmReject",
                {
                  champion: run.candidate_id ?? run.id,
                  previous: run.previous_version ?? "",
                },
              )}
              tone={confirmAction === "approve" ? "default" : "danger"}
              loading={actionBusy}
              onCancel={() => {
                if (!actionBusy) setConfirmAction(null);
              }}
              onConfirm={() => {
                if (!actionBusy) void executeAction(confirmAction);
              }}
            />
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="border-b border-border pb-4">
          <Title
            title={
              <span className="flex flex-wrap items-center gap-inline">
                <span>{t("runs.gate")}</span>
                {gate?.status && <CtStatusBadge status={gate.status} />}
              </span>
            }
          />
        </CardHeader>
        <CardContent className="flex flex-col gap-section">
          {gate ? (
            <>
              {gate.reason && gate.reason !== run.reason && (
                <p className="wrap-anywhere text-style-body text-color-foreground">
                  {reason(gate.reason)}
                </p>
              )}
              <div className="grid grid-cols-1 gap-section sm:grid-cols-2 lg:grid-cols-3">
                <InfoItem
                  label={t("runs.metric")}
                  value={
                    gate.metric
                      ? t(`self.options.${gate.metric}`, {
                          defaultValue: gate.metric,
                        })
                      : "—"
                  }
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
                <InfoItem
                  label={t("runs.margin")}
                  value={number(gate.margin)}
                  valueClassName="font-mono tabular-nums"
                />
                <InfoItem
                  label={t("runs.historicalCandidate")}
                  value={number(gate.historical.candidate?.primary)}
                  valueClassName="font-mono tabular-nums"
                />
                <InfoItem
                  label={t("runs.historicalChampion")}
                  value={number(gate.historical.champion?.primary)}
                  valueClassName="font-mono tabular-nums"
                />
              </div>
            </>
          ) : (
            <p className="text-style-body text-color-muted-foreground">
              {t("runs.noGate")}
            </p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="border-b border-border pb-4">
          <Title title={t("runs.pipeline")} />
        </CardHeader>
        <CardContent>
          <Table
            data={run.steps}
            getRowId={(row) => row.public_id}
            columns={columns}
            emptyMessage={t("runs.noSteps")}
          />
        </CardContent>
      </Card>
      <CollapsibleSection title={t("runs.references")}>
        <div className="grid grid-cols-1 gap-section sm:grid-cols-2 lg:grid-cols-3">
          <InfoItem label={t("fields.id")}>
            <ResourceId value={run.id} copyable />
          </InfoItem>
          <InfoItem label={t("labels.window")}>
            <WindowLink id={run.window_id} />
          </InfoItem>
          <InfoItem label={t("fields.candidate")}>
            <ResourceId value={run.candidate_id} copyable />
          </InfoItem>
          <InfoItem label={t("runs.job")}>
            <div className="flex flex-wrap items-center gap-1.5">
              {run.training_job_display_name && (
                <span className="text-style-body-strong text-color-foreground">
                  {run.training_job_display_name}
                </span>
              )}
              <ResourceId
                value={run.training_job_id}
                copyable
                to={
                  job.data?.workspace_id
                    ? routes.trainingJob(job.data.workspace_id, job.data.id)
                    : undefined
                }
              />
            </div>
          </InfoItem>
          <InfoItem label={t("runs.build")}>
            <div className="flex flex-wrap items-center gap-1.5">
              {run.build_display_name && (
                <span className="text-style-body-strong text-color-foreground">
                  {run.build_display_name}
                </span>
              )}
              <ResourceId
                value={run.build_id}
                copyable
                to={
                  run.build_id
                    ? buildDeploymentPath({
                        projectId,
                        buildId: run.build_id,
                      })
                    : undefined
                }
              />
            </div>
          </InfoItem>
          <InfoItem label={t("runs.deployment")}>
            <div className="flex flex-wrap items-center gap-1.5">
              {run.deployment_display_name && (
                <span className="text-style-body-strong text-color-foreground">
                  {run.deployment_display_name}
                </span>
              )}
              <ResourceId
                value={run.deployment_id}
                copyable
                to={
                  run.deployment_id && run.build_id
                    ? runDeploymentPath(
                        projectId,
                        run.build_id,
                        run.deployment_id,
                      )
                    : undefined
                }
              />
            </div>
          </InfoItem>
          <InfoItem label={t("runs.previous")}>
            <div className="flex flex-wrap items-center gap-1.5">
              {run.previous_deployment_display_name && (
                <span className="text-style-body-strong text-color-foreground">
                  {run.previous_deployment_display_name}
                </span>
              )}
              <ResourceId
                value={run.previous_deployment_id}
                copyable
                to={
                  previous.data?.build_id
                    ? runDeploymentPath(
                        projectId,
                        previous.data.build_id,
                        previous.data.id,
                      )
                    : undefined
                }
              />
            </div>
          </InfoItem>
          <InfoItem label={t("runs.gateChecksum")}>
            <ResourceId value={gate?.checksum ?? null} copyable />
          </InfoItem>
        </div>
      </CollapsibleSection>
    </>
  );
}

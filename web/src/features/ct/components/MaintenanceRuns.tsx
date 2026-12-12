import type { ColumnDef } from "@tanstack/react-table";
import { BrainCircuit, Box, GitBranch, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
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
import {
  buildDeploymentPath,
  runDeploymentPath,
} from "@/features/deployments/navigation";
import { Callout } from "@/shared/components/Callout";
import { Card, CardContent } from "@/shared/components/Card";
import { PageBody } from "@/shared/components/PageBody";
import {
  ProgressLine,
  type ProgressLineState,
} from "@/shared/components/ProgressLine";
import { Table } from "@/shared/components/Table";
import { formatDateTime, formatNumber } from "@/shared/i18n/formatters";
import {
  CtContent,
  CtDetailLink,
  CtId,
  CtList,
  CtMetadata,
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
  const { t, i18n } = useTranslation("ct");
  const query = useMaintenanceRuns(projectId, route.page);
  const date = (value: string | null) =>
    value ? formatDateTime(value, i18n.language) : "—";
  const columns: ColumnDef<MaintenanceRun>[] = [
    {
      id: "run",
      header: t("runs.run"),
      cell: ({ row: { original } }) => (
        <CtDetailLink to={route.detailLink(original.id)}>
          <CtId value={original.id} />
        </CtDetailLink>
      ),
    },
    {
      id: "state",
      header: t("fields.status"),
      cell: ({ row }) => <CtStatusBadge status={row.original.state} />,
    },
    {
      id: "created",
      header: t("runs.created"),
      cell: ({ row }) => date(row.original.created_at),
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
  const { t, i18n } = useTranslation("ct");
  const job = useRunTrainingJob(run.training_job_id);
  const previous = usePreviousDeployment(run.previous_deployment_id);
  const date = (value: string | null) =>
    value ? formatDateTime(value, i18n.language) : "—";
  const number = (value?: number | null) =>
    value == null
      ? "—"
      : formatNumber(value, i18n.language, { maximumFractionDigits: 6 });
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

  const progress = stages.map(({ id, icon, steps }) => {
    const attempt = run.steps.findLast((attempt) =>
      steps.includes(attempt.step),
    );
    let status: CtStatus =
      attempt?.status ?? (activeRun(run) ? "pending" : "skipped");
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
    } else if (
      !activeRun(run) &&
      (status === "running" || status === "dispatched")
    ) {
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
      <PageBody title={t("runs.run")}>
        <div className="space-y-4 p-5">
          <CtMetadata
            fields={[
              [t("fields.id"), <CtId value={run.id} />],
              [t("fields.status"), <CtStatusBadge status={run.state} />],
              [t("runs.created"), date(run.created_at)],
              [t("runs.completed"), date(run.completed_at)],
              [t("runs.cutoverAt"), date(run.cutover_at)],
              [
                t("labels.window"),
                <CtDetailLink to={`?id=${encodeURIComponent(run.window_id)}`}>
                  <CtId value={run.window_id} />
                </CtDetailLink>,
              ],
              [
                t("runs.job"),
                job.data?.workspace_id ? (
                  <CtDetailLink
                    to={`/dashboard/training/workspaces/${job.data.workspace_id}/job/${job.data.id}`}
                  >
                    <CtId value={job.data.id} />
                  </CtDetailLink>
                ) : (
                  <CtId value={run.training_job_id} />
                ),
              ],
              [
                t("runs.build"),
                run.build_id ? (
                  <CtDetailLink
                    to={buildDeploymentPath({
                      projectId,
                      buildId: run.build_id,
                    })}
                  >
                    <CtId value={run.build_id} />
                  </CtDetailLink>
                ) : (
                  "—"
                ),
              ],
              [t("fields.candidate"), <CtId value={run.candidate_id} />],
              [
                t("runs.deployment"),
                run.deployment_id && run.build_id ? (
                  <CtDetailLink
                    to={runDeploymentPath(
                      projectId,
                      run.build_id,
                      run.deployment_id,
                    )}
                  >
                    <CtId value={run.deployment_id} />
                  </CtDetailLink>
                ) : (
                  <CtId value={run.deployment_id} />
                ),
              ],
              [
                t("runs.previous"),
                previous.data?.build_id ? (
                  <CtDetailLink
                    to={runDeploymentPath(
                      projectId,
                      previous.data.build_id,
                      previous.data.id,
                    )}
                  >
                    <CtId value={previous.data.id} />
                  </CtDetailLink>
                ) : (
                  <CtId value={run.previous_deployment_id} />
                ),
              ],
            ]}
          />
          {run.reason && (
            <Callout
              variant={ctStatusTone[run.state] ?? "neutral"}
              title={t("fields.reason")}
              description={reason(run.reason)}
            />
          )}
        </div>
      </PageBody>
      <Card>
        <CardContent className="space-y-4">
          <h2 className="text-style-heading">{t("runs.pipeline")}</h2>
          <div className="overflow-x-auto pb-3">
            <ProgressLine steps={progress} />
          </div>
          <Table
            data={run.steps}
            getRowId={(row) => row.public_id}
            columns={columns}
            emptyMessage={t("runs.noSteps")}
          />
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-4">
          <h2 className="text-style-heading">{t("runs.gate")}</h2>
          {gate ? (
            <>
              <CtMetadata
                fields={[
                  [t("fields.status"), <CtStatusBadge status={gate.status} />],
                  [t("runs.metric"), gate.metric || "—"],
                  [t("fields.candidate"), number(gate.candidate)],
                  [t("fields.champion"), number(gate.champion)],
                  [t("runs.margin"), number(gate.margin)],
                  [
                    t("runs.historicalCandidate"),
                    number(gate.historical.candidate?.primary),
                  ],
                  [
                    t("runs.historicalChampion"),
                    number(gate.historical.champion?.primary),
                  ],
                  [t("fields.checksum"), <CtId value={gate.checksum} />],
                ]}
              />
              {gate.reason && gate.reason !== run.reason && (
                <Callout
                  variant={
                    gate.status === "fail" || gate.status === "error"
                      ? "danger"
                      : "neutral"
                  }
                  title={t("fields.reason")}
                  description={reason(gate.reason)}
                />
              )}
            </>
          ) : (
            <p className="text-style-body text-color-muted-foreground">
              {t("runs.noGate")}
            </p>
          )}
        </CardContent>
      </Card>
    </>
  );
}

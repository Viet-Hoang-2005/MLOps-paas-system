import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { routes } from "@/app/router/paths";
import {
  CtContent,
  CtDetailLink,
  CtStatusBadge,
} from "@/features/ct/components/CtContent";
import { EditableResourceName } from "@/shared/components/data-display/EditableResourceName";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import {
  defaultDisplayName,
  formatResourceLabel,
} from "@/shared/lib/resourceName";
import { toast } from "@/shared/lib/toastStore";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import {
  useEvidenceWindows,
  useMaintenanceRuns,
} from "@/features/ct/hooks/useCtQueries";
import { activeRun } from "@/features/ct/status";
import { useModelProject } from "@/features/projects/hooks/useModelProject";
import { windowStatuses } from "@/features/ct/types";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Table } from "@/shared/components/data-display/Table";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Title } from "@/shared/components/layout/Title";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Divider } from "@/shared/components/ui/Divider";
import { Select } from "@/shared/components/ui/Select";
import {
  replayApi,
  replayFinished,
  type ReplayMode,
  type ReplayScenarioItem,
  type ReplaySession,
} from "@/features/ct/api/replayApi";
import type { ConfigRevision, DatasetView } from "@/features/ct/workspaceTypes";
import { automationApi } from "@/features/ct/api/automationApi";
import { Candidate } from "./Candidate";
import { ScenarioFormView } from "./ScenarioFormView";
import {
  ArrowUpRight,
  Loader2,
  Pause,
  Play,
  Plus,
  Square,
  StepForward,
} from "lucide-react";

export function Replay({
  projectId,
  snapshots,
  revisions,
  candidateEnabled,
}: {
  projectId: string;
  snapshots: DatasetView[];
  revisions: ConfigRevision[];
  candidateEnabled: boolean;
}) {
  const { t, number } = useCtFormatters();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const subviewParam = params.get("subview");
  const subview: "single" | "matrix" | "compare" =
    subviewParam === "matrix" || subviewParam === "compare"
      ? subviewParam
      : "single";
  const selected = params.get("session");
  const trial = candidateEnabled
    ? revisions.find(
        (row) =>
          row.id === params.get("trial_revision") &&
          row.state === "published" &&
          row.baseline === "ready" &&
          row.document.bindings.recipe_id,
      )
    : undefined;
  const scenarios = useQuery({
    queryKey: ctQueryKeys.replayScenarios(projectId),
    queryFn: ({ signal }) => replayApi.scenarios(projectId, signal),
    retry: false,
  });
  const sessions = useQuery({
    queryKey: ctQueryKeys.replaySessions(projectId),
    queryFn: ({ signal }) => replayApi.sessions(projectId, signal),
    refetchInterval: ({ state }) =>
      state.data?.some((row) => !replayFinished(row)) ? 2000 : false,
    retry: false,
  });
  const active = sessions.data?.find((row) => !replayFinished(row));
  const session = selected
    ? sessions.data?.find((row) => row.id === selected)
    : (active ?? sessions.data?.[0]);
  const executionMode =
    session?.execution_mode ??
    scenarios.data?.find((item) => item.id === session?.scenario_id)?.document
      .execution_mode;
  const launchable = (scenarios.data ?? []).filter(
    ({ document }) =>
      document.execution_mode !== "candidate_only" || candidateEnabled,
  );
  const readingReport =
    !!session && replayFinished(session) && params.get("view") === "report";
  const [editOverride, setEditing] = useState<boolean>();
  const editing = editOverride ?? Boolean(trial);
  const [scenarioId, setScenarioId] = useState("");
  const [mode, setMode] = useState<ReplayMode>("step");
  const [confirmStopSession, setConfirmStopSession] =
    useState<ReplaySession | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pendingStart = useRef<{ signature: string; key: string }>(null);

  function choose(id: string) {
    const next = new URLSearchParams(params);
    next.set("session", id);
    next.delete("view");
    next.delete("trial_revision");
    setParams(next);
    setEditing(false);
  }

  async function execute(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("self.error")));
    } finally {
      void sessions.refetch();
      setBusy(false);
    }
  }

  async function remember(row: ReplaySession) {
    const queryKey = ctQueryKeys.replaySessions(projectId);
    await client.cancelQueries({ queryKey });
    client.setQueryData<ReplaySession[]>(queryKey, (old = []) => [
      row,
      ...old.filter((item) => item.id !== row.id),
    ]);
    await Promise.all([
      client.invalidateQueries({
        queryKey: ctQueryKeys.windows(projectId, 1, row.execution.episode_key),
      }),
      client.invalidateQueries({
        queryKey: ctQueryKeys.runs(projectId, 1, row.execution.episode_key),
      }),
    ]);
  }

  function start(scenario: string, prior: string | null, nextMode: ReplayMode) {
    return execute(async () => {
      const signature = JSON.stringify([scenario, prior, nextMode]);
      if (pendingStart.current?.signature !== signature)
        pendingStart.current = { signature, key: crypto.randomUUID() };
      const row = await replayApi.start(
        scenario,
        nextMode,
        prior,
        pendingStart.current.key,
      );
      pendingStart.current = null;
      await remember(row);
      choose(row.id);
    });
  }

  if (subview === "matrix" || subview === "compare") {
    return (
      <Navigate
        to={`${routes.experiments}?section=${subview}`}
        replace
      />
    );
  }

  if (readingReport && session) {
    return (
      <Navigate
        to={routes.projectCtReplayReport(projectId, session.id)}
        replace
      />
    );
  }

  return (
    <div className="flex flex-col min-w-0 gap-section">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild size="md" variant="secondary">
            <Link to={`${routes.experiments}?section=matrix`}>
              {t("r3.subviews.matrix")}
            </Link>
          </Button>
          <Button asChild size="md" variant="secondary">
            <Link to={`${routes.experiments}?section=compare`}>
              {t("r3.subviews.compare")}
            </Link>
          </Button>
        </div>
        {!editing && (
          <Button size="md" icon={<Plus className="h-4 w-4" />} onClick={() => setEditing(true)}>
            {t("self.replayConsole.newScenario")}
          </Button>
        )}
      </div>

      {editing ? (
        <ScenarioFormView
          projectId={projectId}
          snapshots={snapshots}
          revisions={revisions}
          candidateEnabled={candidateEnabled}
          trial={trial}
          onCancel={() => {
            setEditing(false);
            if (trial) {
              const next = new URLSearchParams(params);
              next.delete("trial_revision");
              setParams(next, { replace: true });
            }
          }}
          onSave={async (id) => {
            await scenarios.refetch();
            setScenarioId(id);
            setEditing(false);
            if (trial) {
              const next = new URLSearchParams(params);
              next.delete("trial_revision");
              setParams(next, { replace: true });
            }
          }}
        />
      ) : (
        <CtContent query={scenarios}>
          {(items) => (
            <CtContent query={sessions}>
              {(rows) => (
                <>
                  {launchable.length > 0 && (
                    <LaunchReplay
                      projectId={projectId}
                      scenarios={launchable}
                      scenario={scenarioId}
                      select={setScenarioId}
                      mode={mode}
                      setMode={setMode}
                      busy={busy}
                      disabled={busy || !!active}
                      start={(id) => void start(id, null, mode)}
                      onRenamed={async () => {
                        await Promise.all([
                          client.invalidateQueries({
                            queryKey: ctQueryKeys.replayScenarios(projectId),
                          }),
                          client.invalidateQueries({
                            queryKey: ctQueryKeys.replaySessions(projectId),
                          }),
                        ]);
                      }}
                    />
                  )}
                  {executionMode === "candidate_only" && (
                    <Callout
                      variant="info"
                      title={t("ui.candidateComputeTitle")}
                      description={t("ui.candidateComputeDesc")}
                    />
                  )}
                  {error && (
                    <Callout role="alert" variant="danger" title={error} />
                  )}
                  {!!rows.length && (
                    <div className="max-w-xl">
                      <Select
                        size="lg"
                        placeholder={t("self.choose")}
                        label={t("self.replayConsole.history")}
                        value={session?.id ?? ""}
                        options={rows.map((row) => ({
                          value: row.id,
                          label: t("self.replayConsole.runLabel", {
                            title: formatResourceLabel(
                              row.display_name ||
                                row.scenario_display_name ||
                                items.find((item) => item.id === row.scenario_id)
                                  ?.display_name ||
                                items.find((item) => item.id === row.scenario_id)
                                  ?.document.title ||
                                row.scenario_id,
                              row.id,
                            ),
                            run: number(row.run_number),
                          }),
                          hint: `${t("self.replayConsole.states." + row.state)} · ${number(row.cursor)}/${number(row.total_windows)}`,
                        }))}
                        onChange={choose}
                      />
                    </div>
                  )}
                  {session ? (
                    <Card as="section" padding="md" gap="group" className="min-w-0">
                      <Title
                        title={
                          <span className="inline-flex flex-wrap items-center gap-2">
                            <EditableResourceName
                              name={
                                session.display_name ||
                                defaultDisplayName("replay", session.id)
                              }
                              isDefaultName={
                                session.is_default_name ?? !session.display_name
                              }
                              onSave={async (nextName) => {
                                const updated = await replayApi.renameSession(
                                  session.id,
                                  nextName,
                                );
                                await remember(updated);
                                toast.success(t("fields.sessionNameUpdated"));
                              }}
                            />
                            <ResourceId value={session.id} maxLength={8} />
                          </span>
                        }
                        description={t("self.replayConsole.progressDescription")}
                        badge={
                          <Badge
                            variant={
                              session.state === "failed"
                                ? "danger"
                                : session.state === "completed"
                                  ? "success"
                                  : "info"
                            }
                          >
                            {t("self.replayConsole.states." + session.state)}
                          </Badge>
                        }
                        action={
                          <div className="flex flex-wrap items-center gap-2">
                            {session.allowed_actions.map((action) => (
                              <Button
                                key={action}
                                size="md"
                                loading={busy}
                                disabled={busy}
                                icon={
                                  action === "advance" ? (
                                    <StepForward className="h-4 w-4" />
                                  ) : action === "stop" ? (
                                    <Square className="h-3.5 w-3.5" />
                                  ) : action === "pause" ? (
                                    <Pause className="h-4 w-4" />
                                  ) : action === "resume" ? (
                                    <Play className="h-4 w-4" />
                                  ) : undefined
                                }
                                variant={
                                  action === "stop"
                                    ? "danger-outline"
                                    : "info-outline"
                                }
                                onClick={() => {
                                  if (action === "stop") {
                                    setConfirmStopSession(session);
                                    return;
                                  }
                                  void execute(async () => {
                                    await remember(
                                      await replayApi.command(session, action),
                                    );
                                  });
                                }}
                              >
                                {t("self.replayConsole.actions." + action)}
                              </Button>
                            ))}
                            {replayFinished(session) && (
                              <>
                                <Button
                                  size="md"
                                  loading={busy}
                                  disabled={
                                    busy ||
                                    !!active ||
                                    (executionMode === "candidate_only" &&
                                      !candidateEnabled)
                                  }
                                  onClick={() =>
                                    void start(
                                      session.scenario_id,
                                      session.id,
                                      session.mode,
                                    )
                                  }
                                >
                                  {t("self.replayConsole.runAgain")}
                                </Button>
                                <Button
                                  asChild
                                  size="md"
                                  variant="secondary"
                                >
                                  <Link
                                    to={routes.projectCtReplayReport(
                                      projectId,
                                      session.id,
                                    )}
                                  >
                                    {t("p4.report.show")}
                                  </Link>
                                </Button>
                              </>
                            )}
                          </div>
                        }
                      />
                      <div className="flex flex-col gap-tight">
                        <div className="flex items-center justify-between gap-2 text-style-body">
                          <span
                            className="text-color-foreground tabular-nums"
                            aria-live="polite"
                          >
                            {t("self.replayConsole.windowsDone", {
                              current: number(session.cursor),
                              total: number(session.total_windows),
                            })}
                          </span>
                          <span className="font-mono text-style-caption text-color-muted-foreground tabular-nums">
                            {Math.round(
                              (session.cursor / (session.total_windows || 1)) *
                                100,
                            )}
                            %
                          </span>
                        </div>
                        <Loading
                          variant="progress"
                          showPercent={false}
                          indicatorClassName="motion-reduce:transition-none"
                          aria-label={t("self.replayConsole.progress")}
                          value={session.cursor}
                          max={session.total_windows || 1}
                        />
                      </div>
                      {session.wait_reason && (
                        <Callout
                          variant="info"
                          title={
                            <span className="inline-flex items-center gap-2">
                              <span>{session.wait_reason}</span>
                              {session.state === "running" && (
                                <Loader2
                                  className="h-5 w-5 shrink-0 animate-spin motion-reduce:animate-none text-color-primary"
                                  aria-hidden="true"
                                />
                              )}
                            </span>
                          }
                        />
                      )}
                      {session.error && (
                        <Callout variant="danger" title={session.error} />
                      )}
                      {((candidateEnabled &&
                        executionMode === "candidate_only") ||
                        session.execution.episode_key) && (
                        <div className="flex flex-col gap-group">
                          {candidateEnabled &&
                            executionMode === "candidate_only" && (
                              <SessionCandidate
                                key={`candidate-${session.id}`}
                                session={session}
                              />
                            )}
                          {session.execution.episode_key && (
                            <div className="flex flex-wrap items-center gap-2 text-style-body">
                              <span className="mr-1 text-style-heading text-color-foreground">
                                {t("self.replayConsole.inspectEpisode")}
                              </span>
                              {(["overview", "windows", "runs"] as const).map(
                                (targetTab) => (
                                  <Button
                                    key={targetTab}
                                    asChild
                                    size="sm"
                                    variant="secondary"
                                  >
                                    <Link
                                      to={`?tab=${targetTab}&episode_key=${encodeURIComponent(session.execution.episode_key)}`}
                                    >
                                      {t(`tabs.${targetTab}`)}
                                      <ArrowUpRight
                                        className="h-3.5 w-3.5 text-color-muted-foreground"
                                        aria-hidden="true"
                                      />
                                    </Link>
                                  </Button>
                                ),
                              )}
                            </div>
                          )}
                        </div>
                      )}
                      <ReplayActivity
                        key={session.id}
                        projectId={projectId}
                        session={session}
                      />
                    </Card>
                  ) : (
                    <Placeholder title={t("self.replayConsole.empty")} />
                  )}
                </>
              )}
            </CtContent>
          )}
        </CtContent>
      )}

      <ConfirmDialog
        open={Boolean(confirmStopSession)}
        title={t("ui.confirmStopReplayTitle")}
        description={t("ui.confirmStopReplayDescription")}
        confirmText={t("self.replayConsole.actions.stop")}
        tone="danger"
        loading={busy}
        onCancel={() => {
          if (!busy) setConfirmStopSession(null);
        }}
        onConfirm={() => {
          if (!confirmStopSession || busy) return;
          const target = confirmStopSession;
          void execute(async () => {
            await remember(await replayApi.command(target, "stop"));
            setConfirmStopSession(null);
          });
        }}
      />
    </div>
  );
}

function SessionCandidate({ session }: { session: ReplaySession }) {
  const { t } = useCtFormatters();
  const client = useQueryClient();
  const queryKey = ctQueryKeys.candidate(session.project_id, session.id);
  const finished = replayFinished(session);
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => automationApi.candidate(session.id, signal),
    retry: false,
    refetchInterval: ({ state }) =>
      !state.error && (!finished || (state.data && activeRun(state.data)))
        ? 2000
        : false,
  });
  const { refetch } = query;
  const previous = useRef(finished);
  useEffect(() => {
    if (!previous.current && finished) void refetch();
    previous.current = finished;
  }, [finished, refetch]);
  const mayDecide = !!(
    query.data?.can_approve ||
    query.data?.can_reject ||
    query.data?.can_rollback
  );
  const project = useModelProject(mayDecide ? session.project_id : undefined);
  const endpoint = project.isError ? undefined : project.data?.active_endpoint;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <CtContent query={query}>
      {(run) =>
        run ? (
          <>
            <Candidate
              key={run.id}
              run={run}
              champion={
                endpoint
                  ? {
                      id: endpoint.version_id,
                      name: t("p4.championVersion", {
                        project: project.data?.name,
                        version: endpoint.version_number || endpoint.version_id,
                      }),
                    }
                  : undefined
              }
              busy={busy || query.isError}
              submit={(action) => {
                setError("");
                setBusy(true);
                void (async () => {
                  try {
                    await client.cancelQueries({ queryKey });
                    const result = await automationApi.command(
                      session.id,
                      action,
                      run.id,
                    );
                    client.setQueryData(queryKey, result);
                  } catch (failure) {
                    setError(getApiErrorMessage(failure, t("self.error")));
                  } finally {
                    void refetch();
                    void client.invalidateQueries({
                      queryKey: ctQueryKeys.replaySessions(session.project_id),
                    });
                    void client.invalidateQueries({
                      queryKey: ctQueryKeys.replayReport(
                        session.project_id,
                        session.id,
                      ),
                    });
                    setBusy(false);
                  }
                })();
              }}
            />
            {mayDecide && !endpoint && (
              <Callout title={t("p4.championUnavailable")} variant="warning" />
            )}
            {error && <Callout role="alert" variant="danger" title={error} />}
          </>
        ) : (
          <p className="text-style-body text-color-muted-foreground">
            {t("p4.noCandidate")}
          </p>
        )
      }
    </CtContent>
  );
}

function LaunchReplay({
  projectId,
  scenarios,
  scenario,
  select,
  mode,
  setMode,
  start,
  busy,
  disabled,
  onRenamed,
}: {
  projectId: string;
  scenarios: ReplayScenarioItem[];
  scenario: string;
  select: (id: string) => void;
  mode: ReplayMode;
  setMode: (mode: ReplayMode) => void;
  start: (id: string) => void;
  busy: boolean;
  disabled: boolean;
  onRenamed: () => Promise<void>;
}) {
  const { t } = useCtFormatters();
  const chosen = scenarios.find((item) => item.id === scenario) ?? scenarios[0];
  const id = chosen.id;
  const isTrial = chosen.document.execution_mode === "candidate_only";
  return (
    <Card padding="md" className="flex flex-col gap-group">
      <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
        <Select
          size="lg"
          placeholder={t("self.choose")}
          label={t("self.replayConsole.scenario")}
          value={id}
          onChange={select}
          options={scenarios.map((item) => ({
            label: formatResourceLabel(
              item.display_name ?? item.document.title,
              item.id,
            ),
            value: item.id,
          }))}
        />
        <Select
          size="lg"
          placeholder={t("self.choose")}
          label={t("self.replayConsole.pace")}
          value={mode}
          onChange={(value) => setMode(value as ReplayMode)}
          options={["step", "continuous"].map((value) => ({
            label: t("self.replayConsole." + value),
            value,
          }))}
        />
        <Button
          loading={busy}
          disabled={disabled}
          onClick={() => start(id)}
          data-testid={isTrial ? "automation-trial" : undefined}
        >
          {t(isTrial ? "p4.trial" : "self.replayConsole.createRun")}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-style-caption text-color-muted-foreground">
        <EditableResourceName
          name={chosen.display_name || defaultDisplayName("scenario", chosen.id)}
          isDefaultName={chosen.is_default_name ?? !chosen.display_name}
          onSave={async (nextName) => {
            await replayApi.renameScenario(projectId, chosen.id, nextName);
            await onRenamed();
            toast.success(t("fields.scenarioNameUpdated"));
          }}
        />
        <ResourceId value={chosen.id} maxLength={8} />
      </div>
      {disabled && !busy && (
        <p className="text-style-caption text-color-muted-foreground">
          {t("self.replayConsole.active")}
        </p>
      )}
    </Card>
  );
}

function ReplayActivity({
  projectId,
  session,
}: {
  projectId: string;
  session: ReplaySession;
}) {
  const { t, number, percent } = useCtFormatters();
  const [page, setPage] = useState(1);
  const episode = session.execution.episode_key;
  const running = !replayFinished(session);
  const windows = useEvidenceWindows(projectId, page, episode, running);
  const runs = useMaintenanceRuns(projectId, 1, episode, running);
  const wasRunning = useRef(running);
  const { refetch: refreshWindows } = windows;
  const { refetch: refreshRuns } = runs;
  useEffect(() => {
    if (wasRunning.current && !running) {
      void refreshWindows();
      void refreshRuns();
    }
    wasRunning.current = running;
  }, [running, refreshWindows, refreshRuns]);
  return (
    <div className="flex flex-col min-w-0 gap-group">
      <Divider />
      <Title
        title={t("tabs.windows")}
        description={t("self.replayConsole.windowsDescription")}
      />
      <CtContent query={windows}>
        {(data) => (
          <Table
            data={data.results}
            page={page}
            pageSize={30}
            totalCount={data.count}
            onPageChange={setPage}
            emptyMessage={t("self.replayConsole.noWindows")}
            columns={[
              {
                id: "window",
                header: t("self.replayConsole.windowNumber"),
                accessorFn: (row) => row.ordinal,
                cell: ({ row: { original: row } }) => {
                  const params = new URLSearchParams({
                    tab: "windows",
                    id: row.id,
                  });
                  if (episode) params.set("episode_key", episode);
                  return (
                    <div className="whitespace-nowrap">
                      <CtDetailLink
                        to={`?${params}`}
                        id={
                          row.champion_id
                            ? `${t("fields.champion")} ${row.champion_id.slice(0, 8)}`
                            : row.id.slice(0, 8)
                        }
                      >
                        {t("windows.withPolicy", {
                          number: number(row.ordinal),
                          policy: number(row.policy_version),
                        })}
                      </CtDetailLink>
                    </div>
                  );
                },
              },
              {
                header: t("self.replayConsole.state"),
                cell: ({ row }) => {
                  const { status } = row.original;
                  return windowStatuses.includes(status) ? (
                    <CtStatusBadge status={status} />
                  ) : (
                    <Badge variant="warning" className="wrap-anywhere">
                      {t("self.replayConsole.unknownWindowStatus", {
                        status:
                          status || t("self.replayConsole.missingWindowStatus"),
                      })}
                    </Badge>
                  );
                },
              },
              {
                id: "samples",
                header: t("fields.samples"),
                cell: ({ row }) => (
                  <span className="font-mono tabular-nums">
                    {number(row.original.sample_count)}
                  </span>
                ),
              },
              {
                id: "cbpe",
                header: t("quality.cbpe_error"),
                cell: ({ row }) => (
                  <span className="font-mono tabular-nums">
                    {percent(row.original.estimator?.cbpe_error)}
                  </span>
                ),
              },
              {
                id: "atc",
                header: t("quality.atc_error"),
                cell: ({ row }) => (
                  <span className="font-mono tabular-nums">
                    {percent(row.original.estimator?.atc_error)}
                  </span>
                ),
              },
              {
                id: "drift",
                header: t("windows.driftScore"),
                cell: ({ row: { original: row } }) => {
                  const score = row.drift?.drift_score;
                  const formatted =
                    score !== null && score !== undefined ? number(score) : "—";
                  return row.drift?.has_drift ? (
                    <Badge variant="warning" className="font-mono tabular-nums">
                      {score !== null && score !== undefined
                        ? `${t("evidence.drift")} · ${formatted}`
                        : t("evidence.drift")}
                    </Badge>
                  ) : (
                    <span className="font-mono tabular-nums">{formatted}</span>
                  );
                },
              },
              {
                header: t("self.replayConsole.issue"),
                cell: ({ row }) => (
                  <span className="wrap-anywhere">
                    {row.original.reason ?? row.original.drift?.reason ?? "—"}
                  </span>
                ),
              },
            ]}
          />
        )}
      </CtContent>
      <Divider />
      <Title
        title={t("self.replayConsole.childTasks")}
        description={t("self.replayConsole.childTasksDescription")}
      />
      <CtContent query={runs}>
        {(data) => {
          const active = data.results.filter(
            (row) =>
              activeRun(row) ||
              (session.state === "stopping" && row.id === session.run_id),
          );
          return active.length ? (
            <ul className="flex flex-col gap-inline">
              {active.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center gap-2">
                  <CtStatusBadge status={row.state} />
                  <ResourceId value={row.id} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-style-body text-color-muted-foreground">
              {t("self.replayConsole.noChildTasks")}
            </p>
          );
        }}
      </CtContent>
    </div>
  );
}

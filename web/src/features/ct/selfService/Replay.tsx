import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  CtContent,
  CtMetadata,
  CtStatusBadge,
} from "@/features/ct/components/CtContent";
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
import { Callout } from "@/shared/components/feedback/Callout";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Input } from "@/shared/components/ui/Input";
import { Select } from "@/shared/components/ui/Select";
import {
  replayApi,
  replayFinished,
  type ExecutionMode,
  type ReplayMode,
  type ReplayPreview,
  type ReplaySession,
  type ScenarioDocument,
} from "./replayApi";
import type { ConfigRevision, DatasetView } from "./types";
import { automationApi } from "./automationApi";
import { Candidate } from "./Candidate";
import { CompareRuns } from "./CompareRuns";
import { MatrixWorkspace } from "./MatrixWorkspace";
import { ReplayReport } from "./ReplayReport";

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

  function showReport(id: string, open: boolean) {
    const next = new URLSearchParams(params);
    next.set("session", id);
    if (open) next.set("view", "report");
    else next.delete("view");
    setParams(next);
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

  function switchSubview(nextView: "single" | "matrix" | "compare") {
    const next = new URLSearchParams(params);
    if (nextView === "single") next.delete("subview");
    else next.set("subview", nextView);
    setParams(next);
  }

  function openSessionFromMatrix(sessionId: string, openReport = false) {
    const next = new URLSearchParams(params);
    next.delete("subview");
    next.set("session", sessionId);
    if (openReport) next.set("view", "report");
    else next.delete("view");
    setParams(next);
    setEditing(false);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-style-section-title">{t("tabs.replay")}</h2>
          <div className="flex flex-wrap gap-1">
            {(["single", "matrix", "compare"] as const).map((view) => (
              <Button
                key={view}
                size="sm"
                variant={subview === view ? "primary" : "secondary"}
                data-testid={`replay-subview-${view}`}
                onClick={() => switchSubview(view)}
              >
                {t(`r3.subviews.${view}`)}
              </Button>
            ))}
          </div>
        </div>
        {subview === "single" && !readingReport && (
          <Button
            variant={editing ? "secondary" : "primary"}
            onClick={() => setEditing(!editing)}
          >
            {t(editing ? "self.cancel" : "self.replayConsole.newScenario")}
          </Button>
        )}
      </div>
      {subview === "matrix" ? (
        <MatrixWorkspace
          projectId={projectId}
          revisions={revisions}
          candidateEnabled={candidateEnabled}
          openSession={openSessionFromMatrix}
        />
      ) : subview === "compare" ? (
        <CtContent query={sessions}>
          {(rows) => (
            <CompareRuns
              sessions={rows}
              openSession={openSessionFromMatrix}
            />
          )}
        </CtContent>
      ) : (
        <>
      {editing && !readingReport && (
        <ScenarioForm
          projectId={projectId}
          snapshots={snapshots}
          revisions={revisions}
          candidateEnabled={candidateEnabled}
          trial={trial}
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
      )}
      <CtContent query={scenarios}>
        {(items) => (
          <CtContent query={sessions}>
            {(rows) => (
              <>
                {!readingReport && launchable.length > 0 && (
                  <LaunchReplay
                    scenarios={launchable}
                    scenario={scenarioId}
                    select={setScenarioId}
                    mode={mode}
                    setMode={setMode}
                    disabled={busy || !!active}
                    start={(id) => void start(id, null, mode)}
                  />
                )}
                {error && (
                  <Callout role="alert" variant="danger" title={error} />
                )}
                {!!rows.length && (
                  <Select
                    placeholder={t("self.choose")}
                    label={t("self.replayConsole.history")}
                    value={session?.id ?? ""}
                    options={rows.map((row) => ({
                      value: row.id,
                      label: t("self.replayConsole.runLabel", {
                        title:
                          items.find((item) => item.id === row.scenario_id)
                            ?.document.title ?? row.scenario_id,
                        run: number(row.run_number),
                      }),
                    }))}
                    onChange={choose}
                  />
                )}
                {session && readingReport ? (
                  <Card as="section" padding="md" className="min-w-0 space-y-5">
                    <Button
                      variant="secondary"
                      onClick={() => showReport(session.id, false)}
                    >
                      {t("p4.report.back")}
                    </Button>
                    <SessionReport key={session.id} session={session} />
                  </Card>
                ) : session ? (
                  <Card as="section" padding="md" className="min-w-0 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <h3 className="text-style-heading">
                        {t("self.replayConsole.progress")}
                      </h3>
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
                    </div>
                    <Loading
                      variant="progress"
                      showPercent={false}
                      indicatorClassName="motion-reduce:transition-none"
                      aria-label={t("self.replayConsole.progress")}
                      value={session.cursor}
                      max={session.total_windows || 1}
                    />
                    <p className="text-style-body" aria-live="polite">
                      {t("self.replayConsole.windowsDone", {
                        current: number(session.cursor),
                        total: number(session.total_windows),
                      })}
                    </p>
                    {session.wait_reason && (
                      <p className="text-style-body">{session.wait_reason}</p>
                    )}
                    {session.error && (
                      <Callout variant="danger" title={session.error} />
                    )}
                    <div className="flex flex-wrap gap-2">
                      {session.allowed_actions.map((action) => (
                        <Button
                          key={action}
                          disabled={busy}
                          variant={
                            action === "stop" ? "danger-outline" : "secondary"
                          }
                          onClick={() =>
                            void execute(async () => {
                              await remember(
                                await replayApi.command(session, action),
                              );
                            })
                          }
                        >
                          {t("self.replayConsole.actions." + action)}
                        </Button>
                      ))}
                      {replayFinished(session) && (
                        <>
                          <Button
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
                            variant="secondary"
                            onClick={() => showReport(session.id, true)}
                          >
                            {t("p4.report.show")}
                          </Button>
                        </>
                      )}
                    </div>
                    {candidateEnabled && executionMode === "candidate_only" && (
                      <SessionCandidate
                        key={`candidate-${session.id}`}
                        session={session}
                      />
                    )}
                    {session.execution.episode_key && (
                      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3 text-style-caption">
                        <span className="text-color-muted-foreground">
                          {t("self.replayConsole.inspectEpisode")}
                        </span>
                        {(["overview", "windows", "runs"] as const).map(
                          (targetTab) => (
                            <Button
                              key={targetTab}
                              asChild
                              size="inline"
                              variant="link"
                            >
                              <Link
                                to={`?tab=${targetTab}&episode_key=${encodeURIComponent(session.execution.episode_key)}`}
                              >
                                {t(`tabs.${targetTab}`)}
                              </Link>
                            </Button>
                          ),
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
                  !editing && (
                    <Placeholder title={t("self.replayConsole.empty")} />
                  )
                )}
              </>
            )}
          </CtContent>
        )}
      </CtContent>
        </>
      )}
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
          <p className="border-t border-border pt-4 text-style-body text-color-muted-foreground">
            {t("p4.noCandidate")}
          </p>
        )
      }
    </CtContent>
  );
}

function SessionReport({ session }: { session: ReplaySession }) {
  const { t } = useCtFormatters();
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const query = useQuery({
    queryKey: ctQueryKeys.replayReport(session.project_id, session.id),
    queryFn: ({ signal }) => automationApi.report(session.id, signal),
    retry: false,
  });
  async function download(format: "json" | "csv") {
    setExporting(true);
    setError("");
    try {
      const blob = await automationApi.download(session.id, format);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `replay-${session.id}.${format}`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("p4.report.exportFailed")));
    } finally {
      setExporting(false);
    }
  }
  return (
    <>
      {error && <Callout role="alert" variant="danger" title={error} />}
      <CtContent query={query}>
        {(payload) => (
          <ReplayReport
            payload={payload}
            exporting={exporting}
            exportReport={(format) => void download(format)}
          />
        )}
      </CtContent>
    </>
  );
}

function LaunchReplay({
  scenarios,
  scenario,
  select,
  mode,
  setMode,
  start,
  disabled,
}: {
  scenarios: { id: string; document: ScenarioDocument }[];
  scenario: string;
  select: (id: string) => void;
  mode: ReplayMode;
  setMode: (mode: ReplayMode) => void;
  start: (id: string) => void;
  disabled: boolean;
}) {
  const { t } = useCtFormatters();
  const chosen = scenarios.find((item) => item.id === scenario) ?? scenarios[0];
  const id = chosen.id;
  const isTrial = chosen.document.execution_mode === "candidate_only";
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Select
        placeholder={t("self.choose")}
        label={t("self.replayConsole.scenario")}
        value={id}
        onChange={select}
        options={scenarios.map((item) => ({
          label: item.document.title,
          value: item.id,
        }))}
      />
      <Select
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
        disabled={disabled}
        onClick={() => start(id)}
        data-testid={isTrial ? "automation-trial" : undefined}
      >
        {t(isTrial ? "p4.trial" : "self.replayConsole.createRun")}
      </Button>
      {disabled && (
        <p className="text-style-caption text-color-muted-foreground">
          {t("self.replayConsole.active")}
        </p>
      )}
    </div>
  );
}

function ScenarioForm({
  projectId,
  snapshots,
  revisions,
  candidateEnabled,
  trial,
  onSave,
}: {
  projectId: string;
  snapshots: DatasetView[];
  revisions: ConfigRevision[];
  candidateEnabled: boolean;
  trial?: ConfigRevision;
  onSave: (id: string) => Promise<void>;
}) {
  const { t, number, date } = useCtFormatters();
  const [snapshot, setSnapshot] = useState(
    trial?.document.bindings.dataset_id ?? "",
  );
  const [revisionId, setRevision] = useState(trial?.id ?? "");
  const [title, setTitle] = useState(() => {
    if (!trial) return "";
    const name = t("p4.trialName", { title: trial.document.title });
    return Array.from(name).length <= 80 ? name : trial.document.title;
  });
  const [executionMode, setExecutionMode] = useState<ExecutionMode>(
    trial ? "candidate_only" : "record_only",
  );
  const [labelClock, setLabelClock] =
    useState<ScenarioDocument["label_clock"]["mode"]>("fixed_delay");
  const [limit, setLimit] = useState(128);
  const [delay, setDelay] = useState(0.25);
  const [result, setResult] = useState<{
    document: ScenarioDocument;
    preview: ReplayPreview;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const eligible = revisions.filter(
    (row) =>
      row.immutable &&
      row.document.mode === "replay" &&
      !!row.document.bindings.champion_version_id,
  );
  const ready = snapshots.filter(
    (row) =>
      row.state === "ready" &&
      eligible.some(
        (revision) => revision.document.bindings.dataset_id === row.id,
      ),
  );
  const compatible = eligible.filter(
    (row) => row.document.bindings.dataset_id === snapshot,
  );
  const revision = compatible.find((row) => row.id === revisionId);
  const dataset = ready.find((row) => row.id === snapshot);
  async function act(save: boolean) {
    if (!revision || !dataset || !title.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      if (save && result) {
        const row = await replayApi.save(projectId, result.document);
        await onSave(row.id);
        return;
      }
      const { document } = revision;
      const maxRows = Math.min(
        dataset.rows ?? 0,
        document.window.size_rows * limit,
        2_560_000,
      );
      const scenario: ScenarioDocument = {
        kind: "replay.scenario",
        schema_version: 1,
        title: title.trim(),
        seed: document.seed,
        bindings: {
          policy_revision_id: revision.id,
          dataset_id: snapshot,
          champion_version_id: document.bindings.champion_version_id!,
        },
        scoring: {
          source: "live_version",
          batch_size: 100,
          max_concurrency: 2,
        },
        event_clock: {
          start_at: new Date(
            Date.parse(dataset.created_at) - maxRows * 1000,
          ).toISOString(),
          seconds_per_sample: 1,
        },
        label_clock:
          labelClock === "dataset_column"
            ? { mode: labelClock }
            : {
                mode: labelClock,
                delay_windows_min: delay,
                delay_windows_max: delay,
              },
        pace: { mode: "step", window_wall_seconds: 600 },
        limits: {
          max_rows: maxRows,
          max_predictions: maxRows,
          max_windows: limit,
          deadline_at: document.run_limits.deadline_at,
          max_wall_seconds: document.run_limits.max_wall_seconds,
        },
        isolation: "isolated",
        execution_mode: executionMode,
      };
      setResult({
        document: scenario,
        preview: await replayApi.preview(projectId, scenario),
      });
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("self.error")));
    } finally {
      setBusy(false);
    }
  }
  const preview = result?.preview;
  if (!ready.length)
    return <Placeholder title={t("self.replayConsole.needsInputs")} />;

  return (
    <Card as="section" padding="md" className="min-w-0 space-y-4">
      <h3 className="text-style-heading">
        {t("self.replayConsole.newScenario")}
      </h3>
      <fieldset
        disabled={busy}
        className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-3"
      >
        <Input
          label={t("self.replayConsole.title")}
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            setResult(undefined);
          }}
        />
        <Select
          placeholder={t("self.choose")}
          label={t("self.snapshots")}
          value={snapshot}
          disabled={busy}
          options={ready.map((row) => ({ value: row.id, label: row.title }))}
          onChange={(id) => {
            setSnapshot(id);
            setRevision("");
            setResult(undefined);
          }}
        />
        <Select
          placeholder={t("self.choose")}
          label={t("self.revision")}
          value={revisionId}
          disabled={busy || !snapshot}
          options={compatible.map((row) => ({
            value: row.id,
            label: `#${number(row.revision)} · ${row.document.title}`,
          }))}
          onChange={(id) => {
            setRevision(id);
            setResult(undefined);
          }}
        />
        <Select
          placeholder={t("self.choose")}
          label={t("self.replayConsole.execution")}
          value={executionMode}
          disabled={busy}
          options={(candidateEnabled
            ? ["record_only", "candidate_only"]
            : ["record_only"]
          ).map((value) => ({
            label: t("self.replayConsole." + value),
            value,
          }))}
          onChange={(value) => {
            setExecutionMode(value as ExecutionMode);
            setResult(undefined);
          }}
        />
        <Input
          type="number"
          label={t("self.replayConsole.maxWindows")}
          value={Number.isFinite(limit) ? limit : ""}
          onChange={(event) => {
            setLimit(event.target.valueAsNumber);
            setResult(undefined);
          }}
        />
        <Select
          placeholder={t("self.choose")}
          label={t("self.arrival")}
          value={labelClock}
          disabled={busy}
          options={["fixed_delay", "dataset_column"].map((value) => ({
            label: t("self.replayConsole." + value),
            value,
          }))}
          onChange={(value) => {
            setLabelClock(value as typeof labelClock);
            setResult(undefined);
          }}
        />
        {labelClock === "fixed_delay" && (
          <Input
            type="number"
            step="any"
            label={t("self.replayConsole.delay")}
            value={Number.isFinite(delay) ? delay : ""}
            onChange={(event) => {
              setDelay(event.target.valueAsNumber);
              setResult(undefined);
            }}
          />
        )}
      </fieldset>
      {error && <Callout role="alert" variant="danger" title={error} />}
      {preview && (
        <>
          <CtMetadata
            fields={[
              [
                t("self.replayConsole.windowCount"),
                number(preview.windows?.count),
              ],
              [
                t("self.replayConsole.fullWindows"),
                number(preview.windows?.full),
              ],
              [
                t("self.replayConsole.partialRows"),
                number(preview.windows?.partial_rows),
              ],
              [
                t("self.replayConsole.predictions"),
                number(preview.predictions),
              ],
              [
                t("self.replayConsole.verifyLabels"),
                number(preview.label_quota?.verify),
              ],
              [
                t("self.replayConsole.trainLabels"),
                number(preview.label_quota?.train),
              ],
              [
                t("self.replayConsole.gateLabels"),
                number(preview.label_quota?.gate),
              ],
              [
                t("self.replayConsole.wallEstimate"),
                number(preview.estimate?.wall_seconds),
              ],
              [
                t("self.replayConsole.cpuEstimate"),
                number(preview.estimate?.vcpu_seconds),
              ],
              [
                t("overview.deadline"),
                date(result.document.limits.deadline_at),
              ],
              [
                t("self.replayConsole.maxWallSeconds"),
                number(result.document.limits.max_wall_seconds),
              ],
            ]}
          />
          {preview.errors.length > 0 && (
            <Callout
              role="alert"
              variant="danger"
              title={t("self.invalid")}
              description={preview.errors.map((issue, index) => (
                <span className="block break-words" key={index}>
                  {issue.path} · {issue.message}
                </span>
              ))}
            />
          )}
          {preview.blocked.length > 0 && (
            <Callout
              role="alert"
              variant="warning"
              title={t("self.replayConsole.blocked")}
              description={preview.blocked.map(({ feature, missing }) => (
                <span className="block break-words" key={feature}>
                  {t("self.options." + feature)} · {missing.join(", ")}
                </span>
              ))}
            />
          )}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          disabled={
            busy ||
            !title.trim() ||
            !revision ||
            !Number.isFinite(limit) ||
            (labelClock === "fixed_delay" && !Number.isFinite(delay))
          }
          onClick={() => void act(false)}
        >
          {t("self.preview")}
        </Button>
        <Button
          disabled={
            busy ||
            !preview?.valid ||
            !preview.checksum ||
            !!preview.blocked.length
          }
          onClick={() => void act(true)}
        >
          {t("self.replayConsole.saveScenario")}
        </Button>
      </div>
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
  const { t, number } = useCtFormatters();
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
    <div className="min-w-0 space-y-3">
      <h4 className="text-style-heading">{t("tabs.windows")}</h4>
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
                header: t("self.replayConsole.windowNumber"),
                accessorFn: (row) => number(row.ordinal),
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
                header: t("self.replayConsole.issue"),
                cell: ({ row }) => (
                  <span className="wrap-anywhere">
                    {row.original.reason ?? row.original.drift.reason}
                  </span>
                ),
              },
            ]}
          />
        )}
      </CtContent>
      <h4 className="text-style-heading">
        {t("self.replayConsole.childTasks")}
      </h4>
      <CtContent query={runs}>
        {(data) => {
          const active = data.results.filter(
            (row) =>
              activeRun(row) ||
              (session.state === "stopping" && row.id === session.run_id),
          );
          return active.length ? (
            <ul className="space-y-2">
              {active.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center gap-2">
                  <CtStatusBadge status={row.state} />
                  <code className="wrap-anywhere text-style-code-sm">
                    {row.id}
                  </code>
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

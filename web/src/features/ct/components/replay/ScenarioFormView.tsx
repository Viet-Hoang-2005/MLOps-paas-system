import { useEffect, useRef, useState } from "react";
import { useBlocker } from "react-router-dom";
import { CtMetadata } from "@/features/ct/components/CtContent";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { getApiErrorMessage } from "@/shared/api/errors";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Title } from "@/shared/components/layout/Title";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Input } from "@/shared/components/ui/Input";
import { Select } from "@/shared/components/ui/Select";
import {
  DISPLAY_NAME_MAX_LENGTH,
  formatResourceLabel,
} from "@/shared/lib/resourceName";
import {
  replayApi,
  type ExecutionMode,
  type ReplayPreview,
  type ScenarioDocument,
} from "@/features/ct/api/replayApi";
import type { ConfigRevision, DatasetView } from "@/features/ct/workspaceTypes";
import { ArrowLeft } from "lucide-react";

export function ScenarioFormView({
  projectId,
  snapshots,
  revisions,
  candidateEnabled,
  trial,
  onSave,
  onCancel,
}: {
  projectId: string;
  snapshots: DatasetView[];
  revisions: ConfigRevision[];
  candidateEnabled: boolean;
  trial?: ConfigRevision;
  onSave: (id: string) => Promise<void>;
  onCancel: () => void;
}) {
  const { t, number, date } = useCtFormatters();
  const [initial] = useState<{
    snapshot: string;
    revisionId: string;
    title: string;
    executionMode: ExecutionMode;
    labelClock: ScenarioDocument["label_clock"]["mode"];
    limit: number;
    delay: number;
  }>(() => ({
    snapshot: trial?.document.bindings.dataset_id ?? "",
    revisionId: trial?.id ?? "",
    title: (() => {
      if (!trial) return "";
      const name = t("p4.trialName", { title: trial.document.title });
      return Array.from(name).length <= 80 ? name : trial.document.title;
    })(),
    executionMode: trial ? "candidate_only" : "record_only",
    labelClock: "fixed_delay",
    limit: 128,
    delay: 0.25,
  }));
  const [snapshot, setSnapshot] = useState(initial.snapshot);
  const [revisionId, setRevision] = useState(initial.revisionId);
  const [title, setTitle] = useState(initial.title);
  const [executionMode, setExecutionMode] = useState<ExecutionMode>(
    initial.executionMode,
  );
  const [labelClock, setLabelClock] = useState<
    ScenarioDocument["label_clock"]["mode"]
  >(initial.labelClock);
  const [limit, setLimit] = useState(initial.limit);
  const [delay, setDelay] = useState(initial.delay);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const savedRef = useRef(false);
  const [result, setResult] = useState<{
    document: ScenarioDocument;
    preview: ReplayPreview;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const dirty =
    snapshot !== initial.snapshot ||
    revisionId !== initial.revisionId ||
    title !== initial.title ||
    executionMode !== initial.executionMode ||
    labelClock !== initial.labelClock ||
    limit !== initial.limit ||
    delay !== initial.delay;

  const blocker = useBlocker(() => dirty && !savedRef.current);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function requestCancel() {
    if (dirty && !savedRef.current) {
      setConfirmLeave(true);
      return;
    }
    onCancel();
  }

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
        savedRef.current = true;
        try {
          await onSave(row.id);
        } catch (failure) {
          savedRef.current = false;
          throw failure;
        }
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

  if (!ready.length) {
    return (
      <Card as="section" padding="md" gap="group" className="min-w-0">
        <Title
          title={t("self.replayConsole.newScenario")}
          description={t("self.replayConsole.newScenarioDescription")}
          action={
            <Button size="md" variant="secondary" icon={<ArrowLeft className="w-4 h-4" />} onClick={requestCancel}>
              {t("ui.backToReplay")}
            </Button>
          }
        />
        <Placeholder title={t("self.replayConsole.needsInputs")} />
      </Card>
    );
  }

  return (
    <Card as="section" padding="md" gap="group" className="min-w-0">
      <Title
        title={t("self.replayConsole.newScenario")}
        description={t("self.replayConsole.newScenarioDescription")}
        action={
          <Button size="md" variant="secondary" icon={<ArrowLeft className="w-4 h-4" />} disabled={busy} onClick={requestCancel}>
            {t("ui.backToReplay")}
          </Button>
        }
      />
      <fieldset
        disabled={busy}
        className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-3"
      >
        <Input
          controlSize="lg"
          maxLength={DISPLAY_NAME_MAX_LENGTH}
          label={t("self.replayConsole.title")}
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            setResult(undefined);
          }}
        />
        <Select
          size="lg"
          placeholder={t("self.choose")}
          label={t("self.snapshots")}
          value={snapshot}
          disabled={busy}
          options={ready.map((row) => ({
            value: row.id,
            label: formatResourceLabel(row.display_name ?? row.title, row.id),
          }))}
          onChange={(id) => {
            setSnapshot(id);
            setRevision("");
            setResult(undefined);
          }}
        />
        <Select
          size="lg"
          placeholder={t("self.choose")}
          label={t("self.revision")}
          value={revisionId}
          disabled={busy || !snapshot}
          options={compatible.map((row) => ({
            value: row.id,
            label: `#${number(row.revision)} · ${formatResourceLabel(row.display_name ?? row.document.title, row.id)}`,
          }))}
          onChange={(id) => {
            setRevision(id);
            setResult(undefined);
          }}
        />
        <Select
          size="lg"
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
          controlSize="lg"
          type="number"
          label={t("self.replayConsole.maxWindows")}
          value={Number.isFinite(limit) ? limit : ""}
          onChange={(event) => {
            setLimit(event.target.valueAsNumber);
            setResult(undefined);
          }}
        />
        <Select
          size="lg"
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
            controlSize="lg"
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
                <span className="block wrap-anywhere" key={index}>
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
                <span className="block wrap-anywhere" key={feature}>
                  {t("self.options." + feature)} · {missing.join(", ")}
                </span>
              ))}
            />
          )}
        </>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="secondary"
          loading={busy}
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
          loading={busy}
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
      <ConfirmDialog
        open={confirmLeave || blocker.state === "blocked"}
        tone="danger"
        title={t("fields.unsavedChanges", { ns: "common" })}
        description={t("self.replayConsole.discardChanges")}
        confirmText={t("self.replayConsole.leave")}
        onConfirm={() => {
          savedRef.current = true;
          if (blocker.state === "blocked") {
            setConfirmLeave(false);
            blocker.proceed();
            return;
          }
          setConfirmLeave(false);
          onCancel();
        }}
        onCancel={() => {
          setConfirmLeave(false);
          if (blocker.state === "blocked") blocker.reset();
        }}
      />
    </Card>
  );
}

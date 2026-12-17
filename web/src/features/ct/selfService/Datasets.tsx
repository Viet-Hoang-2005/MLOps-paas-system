import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useProjectVersions } from "@/features/evolution/hooks/useProjectVersions";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Button } from "@/shared/components/ui/Button";
import { Badge } from "@/shared/components/ui/Badge";
import { Card } from "@/shared/components/ui/Card";
import { Input } from "@/shared/components/ui/Input";
import { Select } from "@/shared/components/ui/Select";
import { Callout } from "@/shared/components/feedback/Callout";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { FileDropzone } from "@/shared/components/files/FileDropzone";
import { Table } from "@/shared/components/data-display/Table";
import { requestIssues, selfServiceApi } from "./api";
import {
  buildHashSplits,
  defaultSplitPercents,
  featureColumns,
  maxDatasetBytes,
  previewCsv,
} from "./csv";
import {
  splitPurposes,
  type DatasetView,
  type DatasetDocument,
  type Issue,
  type SplitPurpose,
} from "./types";

type Selection = Awaited<ReturnType<typeof previewCsv>> & { file: File };
const grid = "grid gap-4 sm:grid-cols-2 xl:grid-cols-3";

export function Datasets({
  projectId,
  snapshots,
}: {
  projectId: string;
  snapshots: DatasetView[];
}) {
  const { t } = useCtFormatters();
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-style-section-title">{t("self.snapshots")}</h2>
        {!open && (
          <Button onClick={() => setOpen(true)}>{t("self.upload")}</Button>
        )}
      </div>
      {open && (
        <DatasetUpload projectId={projectId} onClose={() => setOpen(false)} />
      )}
      {!snapshots.length ? (
        <Placeholder title={t("self.empty")} />
      ) : (
        <ul className="divide-y divide-border rounded-surface border border-border bg-surface">
          {snapshots.map((snapshot) => (
            <Snapshot
              key={snapshot.id}
              projectId={projectId}
              snapshot={snapshot}
            />
          ))}
        </ul>
      )}
    </>
  );
}

function DatasetUpload({
  projectId,
  onClose,
}: {
  projectId: string;
  onClose: () => void;
}) {
  const { t, percent } = useCtFormatters();
  const client = useQueryClient();
  const versions = useProjectVersions(projectId);
  const [version, setVersion] = useState("");
  const schema = useQuery({
    queryKey: ctQueryKeys.datasetSchema(projectId, version),
    queryFn: ({ signal }) =>
      selfServiceApi.versionSchema(projectId, version, signal),
    enabled: !!version,
    retry: false,
  });
  const features = featureColumns(schema.data);
  const [data, setData] = useState<Selection>();
  const [labels, setLabels] = useState<Selection>();
  const [title, setTitle] = useState("");
  const [sampleId, setSampleId] = useState("");
  const [label, setLabel] = useState("");
  const [positive, setPositive] = useState("1");
  const [negative, setNegative] = useState("0");
  const [eventTime, setEventTime] = useState("");
  const [arrival, setArrival] = useState("");
  const [eventClock, setEventClock] = useState<
    "ordinal_column" | "timestamp_column"
  >("ordinal_column");
  const [labelClock, setLabelClock] = useState<
    "ordinal_column" | "timestamp_column"
  >("ordinal_column");
  const [purpose, setPurpose] = useState<SplitPurpose | "hash">("hash");
  const [splitSeed, setSplitSeed] = useState(1701);
  const [splitPercents, setSplitPercents] = useState<Record<SplitPurpose, number>>(
    () => ({ ...defaultSplitPercents }),
  );
  const [sourceMode, setSourceMode] = useState<"upload" | "artifact">("upload");
  const [artifactId, setArtifactId] = useState("");
  const [delimiter, setDelimiter] = useState<DatasetDocument["format"]["delimiter"]>(",");
  const splitSum = splitPurposes.reduce(
    (sum, item) => sum + (Number.isFinite(splitPercents[item]) ? splitPercents[item] : 0),
    0,
  );
  const referenceArtifacts = schema.data?.reference_artifacts ?? [];
  const selectedArtifact = referenceArtifacts.find((item) => item.id === artifactId);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useState("");
  const [issues, setIssues] = useState<Issue[]>([]);
  const [uploadKey, setUploadKey] = useState(() => crypto.randomUUID());
  const [labelUploadKey, setLabelUploadKey] = useState(() =>
    crypto.randomUUID(),
  );
  const mappingIntent = useRef<{ body: string; key: string }>(null);
  async function read(file: File | null, separate: boolean) {
    setError("");
    setIssues([]);
    setPreview(false);
    setLabelUploadKey(crypto.randomUUID());
    if (separate) setLabels(undefined);
    else {
      setUploadKey(crypto.randomUUID());
      setData(undefined);
      setLabels(undefined);
      setSampleId("");
      setEventTime("");
    }
    setLabel("");
    setArrival("");
    if (!file) return;
    if (!file.size || file.size > maxDatasetBytes) {
      setError(t("self.csvError"));
      return;
    }
    setBusy(true);
    try {
      const selection = { ...(await previewCsv(file)), file };
      if (separate) setLabels(selection);
      else {
        setData(selection);
        setTitle(file.name);
      }
    } catch {
      setError(t("self.csvError"));
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    if ((sourceMode === "upload" && !data) || (sourceMode === "artifact" && !selectedArtifact) || busy) return;
    if (purpose === "hash" && splitSum !== 100) {
      setError(t("self.splitSumError"));
      return;
    }
    setBusy(true);
    setProgress(0);
    setError("");
    setIssues([]);
    try {
      const upload =
        sourceMode === "artifact" && selectedArtifact
          ? await selfServiceApi.createArtifactSession(
              projectId,
              version,
              selectedArtifact,
              uploadKey,
            )
          : await selfServiceApi.upload(
              projectId,
              version,
              data!.file,
              uploadKey,
              setProgress,
            );
      if (upload.state === "failed") {
        setError(upload.error_summary[0]?.hint ?? t("self.csvError"));
        return;
      }
      const needsMapping =
        (upload.state === "validating" && upload.expires_at) ||
        (sourceMode === "artifact" && upload.state === "uploading");
      if (needsMapping) {
        const privateLabels =
          sourceMode === "upload" && labels
            ? await selfServiceApi.upload(
                projectId,
                version,
                labels.file,
                labelUploadKey,
              )
            : undefined;
        if (privateLabels && privateLabels.state !== "validating") {
          setError(privateLabels.error_summary[0]?.hint ?? t("self.csvError"));
          return;
        }
        const activeSplits =
          purpose === "hash"
            ? buildHashSplits(splitSeed, splitPercents)
            : [{ purpose, rule: { type: "all" as const } }];
        const document: DatasetDocument = {
          kind: "dataset",
          schema_version: 1,
          title,
          source:
            sourceMode === "artifact" && selectedArtifact
              ? { type: "artifact", artifact_id: selectedArtifact.id }
              : { type: "upload", upload_session_id: upload.id },
          format: {
            encoding: "utf-8",
            header: true,
            delimiter: sourceMode === "artifact" ? delimiter : data!.delimiter,
          },
          columns: {
            sample_id: sampleId
              ? { mode: "column", name: sampleId }
              : { mode: "row_number" },
            group_id: { mode: "none" },
            label: { name: label, positive, negative },
            features,
            ignore:
              sourceMode === "upload" && data
                ? data.headers.filter(
                    (column) =>
                      ![
                        ...features.order,
                        sampleId,
                        label,
                        eventTime,
                        arrival,
                      ].includes(column),
                  )
                : [],
            event_time: eventTime
              ? { mode: eventClock, name: eventTime }
              : { mode: "row_order" },
            label_time: arrival
              ? { mode: labelClock, name: arrival }
              : { mode: "none" },
          },
          splits: activeSplits,
          limits: { max_rows: 5000000, max_bytes: maxDatasetBytes },
        };
        const mapping = { document, expected_version: upload.version };
        const body = JSON.stringify([mapping, privateLabels?.id]);
        if (mappingIntent.current?.body !== body) {
          mappingIntent.current = { body, key: crypto.randomUUID() };
        }
        await selfServiceApi.map(
          projectId,
          upload.id,
          mapping,
          mappingIntent.current.key,
          privateLabels?.id,
        );
      } else if (upload.state !== "ready" && upload.state !== "validating") {
        setError(t("self.expired"));
        return;
      }
      onClose();
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("self.csvError")));
      setIssues(requestIssues(failure));
    } finally {
      setBusy(false);
      setProgress(undefined);
      await client.invalidateQueries({
        queryKey: ctQueryKeys.datasets(projectId),
      });
    }
  }
  const options = (items: string[]) =>
    [...new Set(items.filter(Boolean))].map((value) => ({
      value,
      label: value,
    }));
  const labelHeaders = (labels ?? data)?.headers ?? [];
  const selectable = (data?.headers ?? []).filter(
    (column) => !features.order.includes(column),
  );
  const inputReady =
    !!features.order.length &&
    !!label &&
    !!title.trim() &&
    !!positive &&
    !!negative &&
    (!labels ||
      (!!sampleId &&
        labels.headers.includes(sampleId) &&
        labels.delimiter === data?.delimiter));
  const chooser = (separate: boolean, selection?: Selection) => (
    <FileDropzone
      accept=".csv,text/csv"
      title={selection?.file.name ?? t(separate ? "self.labels" : "self.data")}
      subtitle={t("self.chooseFile")}
      hint={t(separate ? "self.sharedId" : "self.fileHint")}
      removeTitle={t("self.removeFile")}
      disabled={busy}
      hasFile={!!selection}
      onChange={(file) => void read(file, separate)}
    />
  );
  return (
    <Card as="section" padding="md" className="min-w-0 space-y-4">
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        <Select
          placeholder={t("self.choose")}
          label={t("self.params.bindings_champion_version_id.name")}
          value={version}
          disabled={busy || versions.isPending}
          options={(versions.data ?? [])
            .filter((item) => !item.deletion_requested)
            .map((item) => ({
              value: item.id,
              label: item.version,
            }))}
          onChange={(value) => {
            setVersion(value);
            setPreview(false);
            setUploadKey(crypto.randomUUID());
            setLabelUploadKey(crypto.randomUUID());
          }}
        />
        {versions.isError || schema.isError ? (
          <Callout
            variant="danger"
            title={getApiErrorMessage(
              versions.error ?? schema.error,
              t("self.error"),
            )}
          />
        ) : null}
        {schema.data && !preview && (
          <>
            {referenceArtifacts.length > 0 && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Select
                  label={t("self.sourceMode")}
                  value={sourceMode}
                  disabled={busy}
                  options={[
                    { value: "upload", label: t("self.sourceUpload") },
                    { value: "artifact", label: t("self.sourceArtifact") },
                  ]}
                  onChange={(value) => {
                    setSourceMode(value as "upload" | "artifact");
                    setError("");
                    setIssues([]);
                    setUploadKey(crypto.randomUUID());
                  }}
                />
                {sourceMode === "artifact" && (
                  <Select
                    placeholder={t("self.choose")}
                    label={t("self.existingArtifact")}
                    value={artifactId}
                    disabled={busy}
                    options={referenceArtifacts.map((item) => ({
                      value: item.id,
                      label: item.file_name,
                    }))}
                    onChange={(value) => {
                      setArtifactId(value);
                      const chosen = referenceArtifacts.find((a) => a.id === value);
                      if (chosen) setTitle(chosen.file_name);
                    }}
                  />
                )}
              </div>
            )}
            {sourceMode === "upload" && (
              <div className="grid gap-4 sm:grid-cols-2">
                {chooser(false, data)}
                {data && chooser(true, labels)}
              </div>
            )}
            {!!features.order.length && (
              <p className="break-words text-style-body">
                {t("self.features")} · {features.order.join(", ")}
              </p>
            )}
            {sourceMode === "artifact" && selectedArtifact && (
              <div className={grid}>
                <Input
                  label={t("self.params.title.name")}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
                <Input
                  label={t("self.label")}
                  value={label}
                  onChange={(event) => setLabel(event.target.value)}
                />
                <Input
                  label={t("self.positiveClass")}
                  value={positive}
                  onChange={(event) => setPositive(event.target.value)}
                />
                <Input
                  label={t("self.negativeClass")}
                  value={negative}
                  onChange={(event) => setNegative(event.target.value)}
                />
                <Select
                  label={t("self.delimiter")}
                  value={delimiter}
                  disabled={busy}
                  options={[
                    { value: ",", label: "," },
                    { value: ";", label: ";" },
                    { value: "\t", label: t("self.tabDelimiter") },
                    { value: "|", label: "|" },
                  ]}
                  onChange={(value) =>
                    setDelimiter(value as DatasetDocument["format"]["delimiter"])
                  }
                />
              </div>
            )}
            {sourceMode === "upload" && data && (
              <div className={grid}>
                <Input
                  label={t("self.params.title.name")}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
                <Select
                  placeholder={t("self.choose")}
                  label={t("self.id")}
                  value={sampleId}
                  disabled={busy}
                  options={[
                    { value: "", label: t("self.rowNumber") },
                    ...options(selectable),
                  ]}
                  onChange={setSampleId}
                />
                <Select
                  placeholder={t("self.choose")}
                  label={t("self.label")}
                  value={label}
                  disabled={busy}
                  options={options(labels ? labelHeaders : selectable)}
                  onChange={setLabel}
                />
                <Input
                  label={t("self.positiveClass")}
                  value={positive}
                  onChange={(event) => setPositive(event.target.value)}
                />
                <Input
                  label={t("self.negativeClass")}
                  value={negative}
                  onChange={(event) => setNegative(event.target.value)}
                />
                <Select
                  placeholder={t("self.choose")}
                  label={t("self.time")}
                  value={eventTime}
                  disabled={busy}
                  options={[
                    { value: "", label: t("self.rowOrder") },
                    ...options(selectable),
                  ]}
                  onChange={setEventTime}
                />
                {eventTime && (
                  <Select
                    placeholder={t("self.choose")}
                    label={t("self.clock")}
                    value={eventClock}
                    disabled={busy}
                    options={["ordinal_column", "timestamp_column"].map(
                      (value) => ({ value, label: t("self." + value) }),
                    )}
                    onChange={(value) =>
                      setEventClock(value as typeof eventClock)
                    }
                  />
                )}
                <Select
                  placeholder={t("self.choose")}
                  label={t("self.arrival")}
                  value={arrival}
                  disabled={busy}
                  options={[
                    { value: "", label: t("self.none") },
                    ...options(labels ? labelHeaders : selectable),
                  ]}
                  onChange={setArrival}
                />
                {arrival && (
                  <Select
                    placeholder={t("self.choose")}
                    label={t("self.labelClock")}
                    value={labelClock}
                    disabled={busy}
                    options={["ordinal_column", "timestamp_column"].map(
                      (value) => ({ value, label: t("self." + value) }),
                    )}
                    onChange={(value) =>
                      setLabelClock(value as typeof labelClock)
                    }
                  />
                )}
              </div>
            )}
          </>
        )}
        {preview && (data || selectedArtifact) && (
          <>
            {data && (
              <div className="min-w-0 overflow-auto">
                <Table<string[]>
                  data={data.rows}
                  columns={data.headers.map((header, index) => ({
                    header,
                    id: String(index),
                    accessorFn: (row) => row[index],
                  }))}
                />
              </div>
            )}
            <Select
              placeholder={t("self.choose")}
              label={t("self.split")}
              value={purpose}
              disabled={busy}
              options={["hash", ...splitPurposes].map((value) => ({
                value,
                label: t("self." + value),
              }))}
              onChange={(value) => setPurpose(value as typeof purpose)}
            />
            {purpose === "hash" && (
              <div className="space-y-3">
                <div className="grid gap-4 sm:grid-cols-3">
                  <Input
                    type="number"
                    min={0}
                    max={2147483647}
                    label={t("self.splitSeed")}
                    value={Number.isNaN(splitSeed) ? "" : splitSeed}
                    onChange={(event) => setSplitSeed(event.target.valueAsNumber)}
                  />
                  {splitPurposes.map((item) => (
                    <Input
                      key={item}
                      type="number"
                      min={0}
                      max={100}
                      label={`${t("self." + item)} (%)`}
                      value={
                        Number.isNaN(splitPercents[item])
                          ? ""
                          : splitPercents[item]
                      }
                      onChange={(event) =>
                        setSplitPercents((prev) => ({
                          ...prev,
                          [item]: event.target.valueAsNumber,
                        }))
                      }
                    />
                  ))}
                </div>
                <p
                  className={
                    splitSum === 100
                      ? "text-style-caption text-color-muted-foreground"
                      : "text-style-caption text-color-danger"
                  }
                >
                  {t("self.splitSum", { value: percent(splitSum / 100) })}
                </p>
              </div>
            )}
          </>
        )}
      </fieldset>
      {!!error && (
        <Callout
          role="alert"
          variant="danger"
          title={error}
          description={issues.map((issue, index) => (
            <span className="block break-all" key={index}>
              {issue.path} · {issue.message}
            </span>
          ))}
        />
      )}
      {progress !== undefined && (
        <progress
          className="w-full accent-primary"
          aria-label={t("self.uploading")}
          max={100}
          value={progress}
        />
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={busy} onClick={onClose}>
          {t("self.cancel")}
        </Button>
        {preview ? (
          <>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setPreview(false)}
            >
              {t("self.back")}
            </Button>
            <Button
              disabled={busy || !inputReady}
              onClick={() => void submit()}
            >
              {t("self.create")}
            </Button>
          </>
        ) : (
          <Button
            disabled={busy || !data || !inputReady}
            onClick={() => setPreview(true)}
          >
            {t("self.preview")}
          </Button>
        )}
      </div>
    </Card>
  );
}

function Snapshot({
  projectId,
  snapshot,
}: {
  projectId: string;
  snapshot: DatasetView;
}) {
  const { t, date, number } = useCtFormatters();
  const client = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const rowErrors = useQuery({
    queryKey: ctQueryKeys.datasetErrors(projectId, snapshot.id),
    queryFn: ({ signal }) =>
      selfServiceApi.rowErrors(projectId, snapshot.id, signal),
    enabled: showErrors,
  });
  async function retry() {
    setRetrying(true);
    setError("");
    try {
      await selfServiceApi.retryDataset(projectId, snapshot.id, snapshot.version);
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("self.error")));
    } finally {
      await client.invalidateQueries({
        queryKey: ctQueryKeys.datasets(projectId),
      });
      setRetrying(false);
    }
  }
  async function remove() {
    setDeleting(true);
    setError("");
    try {
      await selfServiceApi.deleteDataset(projectId, snapshot.id);
      setConfirm(false);
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("self.error")));
    } finally {
      await client.invalidateQueries({
        queryKey: ctQueryKeys.datasets(projectId),
      });
      setDeleting(false);
    }
  }
  const active =
    snapshot.state === "deleting" ||
    (snapshot.state === "validating" && !snapshot.expires_at);
  return (
    <li className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="break-all text-style-heading">{snapshot.title}</h3>
            <Badge
              variant={
                snapshot.state === "ready"
                  ? "success"
                  : snapshot.state === "failed"
                    ? "danger"
                    : "info"
              }
            >
              {t(
                snapshot.state === "validating" && snapshot.expires_at
                  ? "self.awaitingMapping"
                  : "self." + snapshot.state,
              )}
            </Badge>
          </div>
          <p className="break-all text-style-caption text-color-muted-foreground">
            {snapshot.file_name} · {date(snapshot.created_at)}
          </p>
          {snapshot.rows != null && (
            <p className="text-style-body">
              {t("self.rows", { value: number(snapshot.rows) })} ·{" "}
              {t("self.positive", { value: number(snapshot.positive_rows) })}
            </p>
          )}
          {snapshot.referenced_by > 0 && (
            <p className="text-style-caption text-color-muted-foreground">
              {t("self.referenced", { value: number(snapshot.referenced_by) })}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {snapshot.state === "failed" && (
            <>
              <Button
                size="sm"
                variant="secondary"
                disabled={retrying}
                onClick={() => void retry()}
              >
                {t("self.retryValidation")}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                aria-expanded={showErrors}
                onClick={() => setShowErrors(!showErrors)}
              >
                {t("self.rowErrors")}
              </Button>
            </>
          )}
          {confirm ? (
            <>
              <Button
                size="sm"
                variant="secondary"
                disabled={deleting}
                onClick={() => setConfirm(false)}
              >
                {t("self.cancel")}
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={deleting || active || snapshot.read_only || snapshot.referenced_by > 0}
                onClick={() => void remove()}
              >
                {t("self.confirm")}
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="danger-outline"
              disabled={active || snapshot.read_only || snapshot.referenced_by > 0}
              onClick={() => setConfirm(true)}
            >
              {t("self.delete")}
            </Button>
          )}
        </div>
      </div>
      {error && <Callout role="alert" variant="danger" title={error} />}
      {snapshot.error_summary.map((issue) => (
        <p key={issue.code} className="text-style-body text-color-danger">
          {number(issue.count)} ·{" "}
          {t("self.hints." + issue.code, { defaultValue: issue.hint })}
        </p>
      ))}
      {showErrors && (
        <div
          className="max-h-60 overflow-auto text-style-body text-color-danger"
          aria-live="polite"
        >
          {rowErrors.isPending && t("self.loading")}
          {rowErrors.isError && (
            <Button size="sm" onClick={() => void rowErrors.refetch()}>
              {t("self.retry")}
            </Button>
          )}
          {rowErrors.data?.map((issue, index) => (
            <p key={index}>
              {t("self.row", { value: number(issue.row) })} · {issue.column} ·{" "}
              {issue.message}
            </p>
          ))}
        </div>
      )}
    </li>
  );
}

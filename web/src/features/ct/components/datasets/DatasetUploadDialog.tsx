import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useProjectVersions } from "@/features/versions/hooks/useProjectVersions";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Table } from "@/shared/components/data-display/Table";
import { BaseDialog } from "@/shared/components/dialogs/BaseDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { Loading } from "@/shared/components/feedback/Loading";
import { FileDropzone } from "@/shared/components/files/FileDropzone";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { CopyButton } from "@/shared/components/ui/CopyButton";
import { Input } from "@/shared/components/ui/Input";
import { Select } from "@/shared/components/ui/Select";
import { requestIssues, ctWorkspaceApi } from "@/features/ct/api/ctWorkspaceApi";
import {
  buildHashSplits,
  defaultSplitPercents,
  featureColumns,
  maxDatasetBytes,
  previewCsv,
} from "@/features/ct/lib/datasetCsv";
import {
  splitPurposes,
  type DatasetDocument,
  type Issue,
  type ReferenceArtifact,
  type SplitPurpose,
} from "@/features/ct/workspaceTypes";

export type DatasetPreviewSource =
  | {
      mode: "upload";
      title: string;
      key: string;
      file: File;
      snapshotId?: string;
    }
  | {
      mode: "artifact";
      title: string;
      artifact: ReferenceArtifact;
      snapshotId?: string;
    };

type Selection = Awaited<ReturnType<typeof previewCsv>> & { file: File };
const grid = "grid gap-4 sm:grid-cols-2 xl:grid-cols-3";

export function DatasetUploadDialog({
  projectId,
  onClose,
  onPreviewChange,
}: {
  projectId: string;
  onClose: (submitted?: boolean) => void;
  onPreviewChange?: (source: DatasetPreviewSource | null) => void;
}) {
  const { t, percent } = useCtFormatters();
  const client = useQueryClient();
  const versions = useProjectVersions(projectId);
  const [version, setVersion] = useState("");
  const schema = useQuery({
    queryKey: ctQueryKeys.datasetSchema(projectId, version),
    queryFn: ({ signal }) =>
      ctWorkspaceApi.versionSchema(projectId, version, signal),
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
  const [splitPercents, setSplitPercents] = useState<
    Record<SplitPurpose, number>
  >(() => ({ ...defaultSplitPercents }));
  const [sourceMode, setSourceMode] = useState<"upload" | "artifact">("upload");
  const [artifactId, setArtifactId] = useState("");
  const [delimiter, setDelimiter] =
    useState<DatasetDocument["format"]["delimiter"]>(",");
  const splitSum = splitPurposes.reduce(
    (sum, item) =>
      sum + (Number.isFinite(splitPercents[item]) ? splitPercents[item] : 0),
    0,
  );
  const referenceArtifacts = schema.data?.reference_artifacts ?? [];
  const selectedArtifact = referenceArtifacts.find(
    (item) => item.id === artifactId,
  );
  const [preview, setPreview] = useState(false);
  const [showAllFeatures, setShowAllFeatures] = useState(false);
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
    if (
      (sourceMode === "upload" && !data) ||
      (sourceMode === "artifact" && !selectedArtifact) ||
      busy
    )
      return;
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
          ? await ctWorkspaceApi.createArtifactSession(
              projectId,
              version,
              selectedArtifact,
              uploadKey,
            )
          : await ctWorkspaceApi.upload(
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
            ? await ctWorkspaceApi.upload(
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
        await ctWorkspaceApi.map(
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
      if (onPreviewChange) {
        if (sourceMode === "upload" && data?.file) {
          onPreviewChange({
            mode: "upload",
            title: title || data.file.name,
            key: uploadKey,
            file: data.file,
            snapshotId: upload.id,
          });
        } else if (sourceMode === "artifact" && selectedArtifact) {
          onPreviewChange({
            mode: "artifact",
            title: title || selectedArtifact.file_name,
            artifact: selectedArtifact,
            snapshotId: upload.id,
          });
        }
      }
      onClose(true);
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
  const sourceReady =
    sourceMode === "artifact" ? Boolean(selectedArtifact) : Boolean(data);
  const inputReady =
    sourceReady &&
    !!features.order.length &&
    !!label &&
    !!title.trim() &&
    !!positive &&
    !!negative &&
    (purpose !== "hash" || splitSum === 100) &&
    (sourceMode === "artifact" ||
      !labels ||
      (!!sampleId &&
        labels.headers.includes(sampleId) &&
        labels.delimiter === data?.delimiter));

  const chooser = (separate: boolean, selection?: Selection) => (
    <FileDropzone
      accept=".csv,text/csv"
      required={!separate}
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
    <BaseDialog
      title={t("self.upload")}
      onClose={() => onClose(false)}
      disabled={busy}
      modal={false}
      className="w-[min(94vw,42rem)]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={() => onClose(false)}>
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
                loading={busy}
                disabled={busy || !inputReady}
                onClick={() => void submit()}
              >
                {t("self.create")}
              </Button>
            </>
          ) : (
            <Button
              disabled={busy || !inputReady}
              onClick={() => setPreview(true)}
            >
              {t("self.preview")}
            </Button>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-section">
        <fieldset disabled={busy} className="flex flex-col min-w-0 gap-section">
          <Select
            size="lg"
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
                <div className="flex flex-col gap-4">
                  <Select
                    size="lg"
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
                      size="lg"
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
                        const chosen = referenceArtifacts.find(
                          (a) => a.id === value,
                        );
                        if (chosen) setTitle(chosen.file_name);
                      }}
                    />
                  )}
                </div>
              )}
              {sourceMode === "upload" && (
                <div className={data ? "grid gap-4 sm:grid-cols-2" : "flex flex-col gap-4"}>
                  {chooser(false, data)}
                  {data && chooser(true, labels)}
                </div>
              )}
              {!!features.order.length && (() => {
                const limit = 6;
                const csvHeaders =
                  sourceMode === "upload" && data ? new Set(data.headers) : null;
                const missingCount = csvHeaders
                  ? features.order.filter((name) => !csvHeaders.has(name)).length
                  : 0;
                const visibleFeatures =
                  showAllFeatures || features.order.length <= limit
                    ? features.order
                    : features.order.slice(0, limit);
                return (
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-style-body-strong text-color-foreground">
                          {t("self.features")} ({features.order.length})
                        </span>
                        <CopyButton
                          value={features.order.join(",")}
                          size="icon"
                          variant="ghost"
                          aria-label={t("actions.copy", { ns: "common" })}
                        />
                        {csvHeaders && missingCount > 0 && (
                          <Badge variant="danger">
                            {t("ui.missingFeatures", { count: missingCount })}
                          </Badge>
                        )}
                      </div>
                      {features.order.length > limit && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setShowAllFeatures((prev) => !prev)}
                        >
                          {showAllFeatures
                            ? t("ui.showLessFeatures")
                            : t("ui.showAllFeatures", {
                                count: features.order.length,
                              })}
                        </Button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {visibleFeatures.map((name) => (
                        <Badge
                          key={name}
                          variant={
                            !csvHeaders
                              ? "neutral"
                              : csvHeaders.has(name)
                                ? "success"
                                : "danger"
                          }
                          className="font-mono"
                        >
                          {name}
                        </Badge>
                      ))}
                    </div>
                  </div>
                );
              })()}
              {sourceMode === "artifact" && selectedArtifact && (
                <div className={grid}>
                  <Input
                    size="lg"
                    label={t("self.params.title.name")}
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                  />
                  <Input
                    size="lg"
                    label={t("self.label")}
                    value={label}
                    onChange={(event) => setLabel(event.target.value)}
                  />
                  <Select
                    size="lg"
                    label={t("self.delimiter")}
                    value={delimiter}
                    disabled={busy}
                    options={[
                      { value: ",", label: "," },
                      { value: ";", label: ";" },
                      { value: "\t", label: t("self.tabDelimiter") },
                    ]}
                    onChange={(value) =>
                      setDelimiter(
                        value as DatasetDocument["format"]["delimiter"],
                      )
                    }
                  />

                  <Input
                    size="lg"
                    label={t("self.positiveClass")}
                    value={positive}
                    onChange={(event) => setPositive(event.target.value)}
                  />
                  <Input
                    size="lg"
                    label={t("self.negativeClass")}
                    value={negative}
                    onChange={(event) => setNegative(event.target.value)}
                  />
                </div>
              )}
              {sourceMode === "upload" && data && (
                <div className={grid}>
                  <Input
                    size="lg"
                    label={t("self.params.title.name")}
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                  />
                  <Select
                    size="lg"
                    placeholder={t("self.choose")}
                    label={t("self.label")}
                    value={label}
                    options={options(
                      labelHeaders.filter((c) => !features.order.includes(c)),
                    )}
                    onChange={setLabel}
                  />
                  <Select
                    size="lg"
                    label={t("self.id")}
                    value={sampleId}
                    options={[
                      { value: "", label: t("self.rowNumber") },
                      ...options(selectable),
                    ]}
                    onChange={setSampleId}
                  />
                  <Input
                    size="lg"
                    label={t("self.positiveClass")}
                    value={positive}
                    onChange={(event) => setPositive(event.target.value)}
                  />
                  <Input
                    size="lg"
                    label={t("self.negativeClass")}
                    value={negative}
                    onChange={(event) => setNegative(event.target.value)}
                  />
                  <Select
                    size="lg"
                    label={t("self.time")}
                    value={eventTime}
                    options={[
                      { value: "", label: t("self.rowOrder") },
                      ...options(selectable),
                    ]}
                    onChange={setEventTime}
                  />
                  {eventTime && (
                    <Select
                      size="lg"
                      label={t("self.clock")}
                      value={eventClock}
                      options={[
                        {
                          value: "ordinal_column",
                          label: t("self.ordinal_column"),
                        },
                        {
                          value: "timestamp_column",
                          label: t("self.timestamp_column"),
                        },
                      ]}
                      onChange={(value) =>
                        setEventClock(value as typeof eventClock)
                      }
                    />
                  )}
                  <Select
                    size="lg"
                    label={t("self.arrival")}
                    value={arrival}
                    options={[
                      { value: "", label: t("self.none") },
                      ...options(labelHeaders),
                    ]}
                    onChange={setArrival}
                  />
                  {arrival && (
                    <Select
                      size="lg"
                      label={t("self.labelClock")}
                      value={labelClock}
                      options={[
                        {
                          value: "ordinal_column",
                          label: t("self.ordinal_column"),
                        },
                        {
                          value: "timestamp_column",
                          label: t("self.timestamp_column"),
                        },
                      ]}
                      onChange={(value) =>
                        setLabelClock(value as typeof labelClock)
                      }
                    />
                  )}
                </div>
              )}
            </>
          )}
          {preview && (
            <>
              {sourceMode === "upload" && data ? (
                <Table<string[]>
                  columns={data.headers.map((header, index) => ({
                    id: String(index),
                    header,
                    cell: ({ row }) => row.original[index] ?? "",
                  }))}
                  data={data.rows}
                />
              ) : (
                <Callout
                  role="status"
                  variant="info"
                  title={title}
                  description={`${selectedArtifact?.file_name ?? ""} · ${t("self.label")}: ${label} (${positive} / ${negative})`}
                />
              )}
              <Select
                size="lg"
                label={t("self.split")}
                value={purpose}
                options={[
                  {
                    value: "hash",
                    label: t("ui.hashWithSeed", {
                      seed: Number.isFinite(splitSeed) ? splitSeed : 1701,
                    }),
                  },
                  ...splitPurposes.map((item) => ({
                    value: item,
                    label: t("self." + item),
                  })),
                ]}
                onChange={(value) => setPurpose(value as typeof purpose)}
              />
              {purpose === "hash" && (
                <div className="flex flex-col gap-group">
                  <div className="grid gap-4 sm:grid-cols-3">
                    <Input
                      size="lg"
                      type="number"
                      min={0}
                      max={2147483647}
                      label={t("self.splitSeed")}
                      value={Number.isNaN(splitSeed) ? "" : splitSeed}
                      onChange={(event) =>
                        setSplitSeed(event.target.valueAsNumber)
                      }
                    />
                    {splitPurposes.map((item) => (
                      <Input
                        key={item}
                        size="lg"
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
        {!preview && schema.data && !inputReady && (
          <Callout
            variant="info"
            descriptionClassName="text-color-foreground"
            description={t(
              sourceMode === "artifact"
                ? "ui.artifactPreviewMissing"
                : "ui.uploadPreviewMissing",
            )}
          />
        )}
        {!!error && (
          <Callout
            role="alert"
            variant="danger"
            title={error}
            description={issues.map((issue, index) => (
              <span className="block wrap-anywhere" key={index}>
                {issue.path} · {issue.message}
              </span>
            ))}
          />
        )}
        {progress !== undefined && (
          <Loading
            variant="progress"
            size="sm"
            text={t("self.uploading")}
            value={progress}
            max={100}
          />
        )}
      </div>
    </BaseDialog>
  );
}

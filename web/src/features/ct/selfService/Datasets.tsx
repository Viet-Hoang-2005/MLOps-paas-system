import { useState } from "react";
import Papa from "papaparse";
import { Upload, FileSpreadsheet } from "lucide-react";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { Button } from "@/shared/components/ui/Button";
import { Badge } from "@/shared/components/ui/Badge";
import { Card } from "@/shared/components/ui/Card";
import { Input } from "@/shared/components/ui/Input";
import { Select } from "@/shared/components/ui/Select";
import { Callout } from "@/shared/components/feedback/Callout";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Table } from "@/shared/components/data-display/Table";
import {
  schema,
  startUpload,
  putUpload,
  type Snapshot,
  type Workspace,
} from "./fixtures";
import {
  digest,
  documentFor,
  initialPicks,
  mapped,
  prepare,
  readCsv,
  splitRules,
  type Csv,
  type Picks,
} from "./csv";
import {
  splitPurposes,
  type SplitPurpose,
  type DatasetMappingRequest,
} from "./types";

type Upload = { name: string; data: Csv; labels?: Csv; picks: Picks };
export function Datasets({
  projectId,
  snapshots,
  update,
}: {
  projectId: string;
  snapshots: Snapshot[];
  update: (change: (data: Workspace) => Workspace) => void;
}) {
  const { t, number, percent, date } = useCtFormatters();
  const [step, setStep] = useState<"file" | "map" | "preview" | null>(null);
  const [file, setFile] = useState<Upload>();
  const [preview, setPreview] = useState<ReturnType<typeof prepare>>();
  const [purpose, setPurpose] = useState<SplitPurpose | "hash">("hash");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [progress, setProgress] = useState(0);
  const [retry, setRetry] = useState<string>();
  const [deleting, setDeleting] = useState<string>();
  function begin(id?: string) {
    setError(false);
    setFile(undefined);
    setPreview(undefined);
    setRetry(id);
    setPurpose("hash");
    setStep("file");
  }
  async function read(input: File, label: boolean) {
    setBusy(true);
    setError(false);
    try {
      if (
        !label &&
        !/^(?!.*\.\.)[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(input.name)
      )
        throw new Error("filename");
      const csv = await readCsv(input);
      const data = label && file ? file.data : csv;
      const labels = label ? csv : undefined;
      setFile({
        name: label && file ? file.name : input.name,
        data,
        labels,
        picks: initialPicks(data, labels),
      });
      setStep("map");
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    if (!file || !preview || busy) return;
    setBusy(true);
    setProgress(0);
    setError(false);
    let snapshot: Snapshot | undefined;
    function save(item: Snapshot) {
      update((old) => ({
        ...old,
        snapshots: [
          item,
          ...old.snapshots.filter((s) => s.id !== item.id && s.id !== retry),
        ],
      }));
    }
    try {
      const text = Papa.unparse([preview.columns, ...preview.rows]);
      const size_bytes = new Blob([text]).size;
      if (size_bytes > 8388608) throw new Error("size");
      const sha256 = await digest(text);
      snapshot = startUpload(projectId, {
        file_name: file.name,
        size_bytes,
        sha256,
      });
      save(snapshot);
      setStep(null);
      await putUpload(snapshot.upload!, setProgress);
      const validating: Snapshot = {
        ...snapshot,
        version: 2,
        upload: null,
        expires_at: null,
        state: "validating",
      };
      save(validating);
      const request: DatasetMappingRequest = {
        expected_version: validating.version,
        document: documentFor(snapshot.id, snapshot.title, file.picks, purpose),
      };
      await new Promise((resolve) => setTimeout(resolve, 400));
      const errors = preview.errors;
      save({
        ...validating,
        state: errors.length ? "failed" : "ready",
        version: 3,
        rows: preview.rows.length,
        positive_rows: preview.positive,
        errors,
        snapshot_digest: errors.length
          ? null
          : await digest(sha256 + JSON.stringify(request.document)),
      });
      setFile(undefined);
      setPreview(undefined);
    } catch {
      if (snapshot) save({ ...snapshot, upload: null, state: "failed" });
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  function pick(patch: Partial<Picks>) {
    if (file) setFile({ ...file, picks: { ...file.picks, ...patch } });
  }
  function select(
    label: string,
    value: string,
    headers: string[],
    onChange: (value: string) => void,
    empty?: string,
  ) {
    return (
      <Select
        label={label}
        value={value}
        onChange={onChange}
        placeholder={t("self.choose")}
        options={[
          ...(empty ? [{ value: "", label: empty }] : []),
          ...headers.map((value) => ({ value, label: value })),
        ]}
      />
    );
  }
  const p = file?.picks;
  const labels = file?.labels;
  const source = (labels ?? file?.data)?.headers ?? [];
  const grid = "grid gap-4 sm:grid-cols-2 xl:grid-cols-3";
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-style-section-title">{t("self.snapshots")}</h2>
        {step ? (
          <Button
            size="md"
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setStep(null);
              setError(false);
              setFile(undefined);
              setPreview(undefined);
            }}
          >
            {t("self.cancel")}
          </Button>
        ) : (
          <Button
            size="md"
            disabled={busy}
            icon={<Upload size={16} />}
            onClick={() => begin()}
          >
            {t("self.upload")}
          </Button>
        )}
      </div>
      {error && (
        <Callout role="alert" variant="danger" title={t("self.csvError")} />
      )}
      {step && (
        <Card as="section" padding="md" className="min-w-0 space-y-5">
          <ol className="flex flex-wrap gap-4 text-style-body-strong">
            {(["file", "map", "preview"] as const).map((key, index) => (
              <li
                key={key}
                aria-current={key === step ? "step" : undefined}
                className={
                  key === step
                    ? "text-color-primary"
                    : "text-color-muted-foreground"
                }
              >
                {index + 1}. <span>{t("self." + key)}</span>
              </li>
            ))}
          </ol>
          {step === "file" && (
            <Input
              label={t("self.data")}
              type="file"
              disabled={busy}
              accept=".csv,text/csv"
              helperText={t("self.fileHint")}
              className="py-4"
              onChange={(e) => {
                const input = e.target.files?.[0];
                if (input) void read(input, false);
                e.target.value = "";
              }}
            />
          )}
          {step === "map" && file && p && (
            <>
              <p className="text-style-body text-color-muted-foreground">
                {schema.version_label} ·{" "}
                {t("self.rows", { value: number(file.data.rows.length) })}
              </p>
              <Input
                type="file"
                className="py-4"
                accept=".csv,text/csv"
                disabled={busy}
                label={t("self.labels")}
                helperText={t("self.join")}
                onChange={(e) => {
                  const input = e.target.files?.[0];
                  if (input) void read(input, true);
                }}
              />
              {(labels || error) && (
                <Button
                  variant="link"
                  size="inline"
                  onClick={() => {
                    setError(false);
                    setFile({
                      ...file,
                      labels: undefined,
                      picks: initialPicks(file.data),
                    });
                  }}
                >
                  {t("self.removeLabels")}
                </Button>
              )}
              <div className={grid}>
                {select(
                  t("self.id"),
                  p.id,
                  file.data.headers,
                  (id) => pick({ id }),
                  labels ? undefined : t("self.rowNumber"),
                )}
                {labels &&
                  select(
                    t("self.labelId"),
                    p.labelId,
                    labels.headers,
                    (labelId) => pick({ labelId }),
                  )}
                {select(t("self.label"), p.label, source, (label) =>
                  pick({ label }),
                )}
                {select(
                  t("self.time"),
                  p.time,
                  file.data.headers,
                  (time) => pick({ time }),
                  t("self.rowOrder"),
                )}
                {select(
                  t("self.arrival"),
                  p.arrival,
                  source,
                  (arrival) => pick({ arrival }),
                  t("self.none"),
                )}
                {(["clock", "labelClock"] as const).map(
                  (key) =>
                    (key === "clock" ? p.time : p.arrival) && (
                      <Select
                        key={key}
                        label={t("self." + key)}
                        value={p[key]}
                        options={["ordinal_column", "timestamp_column"].map(
                          (value) => ({ value, label: t("self." + value) }),
                        )}
                        onChange={(value) => pick({ [key]: value })}
                      />
                    ),
                )}
              </div>
              <h3 className="text-style-heading">{t("self.features")}</h3>
              <div className={grid}>
                {schema.features.map(({ name, kind }, i) => (
                  <div key={name}>
                    {select(
                      name + " · " + t("self." + kind),
                      p.features[i],
                      file.data.headers,
                      (value) =>
                        pick({
                          features: p.features.map((old, j) =>
                            i === j ? value : old,
                          ),
                        }),
                    )}
                  </div>
                ))}
              </div>
              {!mapped(p, !!labels) && (
                <p className="text-style-body text-color-muted-foreground">
                  {t("self.mapHint")}
                </p>
              )}
              <Button
                disabled={busy || error || !mapped(p, !!labels)}
                onClick={() => {
                  setPreview(prepare(file.data, labels, p));
                  setStep("preview");
                }}
              >
                {t("self.preview")}
              </Button>
            </>
          )}
          {step === "preview" && preview && (
            <>
              <div className="text-style-body-strong">
                {t("self.distribution", {
                  positive: number(preview.positive),
                  negative: number(preview.negative),
                  rate: percent(preview.positive / preview.rows.length),
                })}
              </div>
              <div className="min-w-0 overflow-auto">
                <Table<string[]>
                  data={preview.rows.slice(0, 5)}
                  columns={preview.columns.map((header, index) => ({
                    header,
                    id: header,
                    accessorFn: (row) => row[index],
                  }))}
                />
              </div>
              <Select
                label={t("self.split")}
                options={["hash", ...splitPurposes].map((value) => ({
                  value,
                  label: t("self." + value),
                }))}
                value={purpose}
                onChange={(value) => setPurpose(value as typeof purpose)}
              />
              {purpose === "hash" && (
                <dl className={grid}>
                  {splitRules(purpose).map(({ purpose, rule }) => (
                    <div
                      key={purpose}
                      className="flex justify-between gap-3 border-b border-border pb-2 text-style-body"
                    >
                      <dt>{t("self." + purpose)}</dt>
                      <dd>
                        {percent(
                          (rule.hash_split!.percent_to -
                            rule.hash_split!.percent_from) /
                            100,
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setStep("map")}
                >
                  {t("self.back")}
                </Button>
                <Button disabled={busy} onClick={submit}>
                  {t("self.create")}
                </Button>
              </div>
            </>
          )}
        </Card>
      )}
      {!snapshots.length ? (
        <Placeholder title={t("self.empty")} />
      ) : (
        <ul className="divide-y divide-border rounded-surface border border-border bg-surface">
          {snapshots.map((s) => (
            <li key={s.id} className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex min-w-0 items-start gap-3">
                  <FileSpreadsheet
                    className="mt-1 shrink-0 text-color-muted-foreground"
                    size={20}
                    aria-hidden
                  />
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="break-all text-style-heading">
                        {s.title}
                      </h3>
                      <Badge
                        variant={
                          s.state === "ready"
                            ? "success"
                            : s.state === "failed"
                              ? "danger"
                              : "info"
                        }
                      >
                        {t("self." + s.state)}
                      </Badge>
                    </div>
                    <p className="break-all text-style-caption text-color-muted-foreground">
                      {s.file_name} · {date(s.created_at)}
                    </p>
                    {s.rows != null && (
                      <p className="text-style-body">
                        {t("self.rows", { value: number(s.rows) })} ·{" "}
                        {t("self.positive", { value: number(s.positive_rows) })}
                      </p>
                    )}
                    {s.referenced_by > 0 && (
                      <p className="text-style-caption text-color-muted-foreground">
                        {t("self.referenced", {
                          value: number(s.referenced_by),
                        })}
                      </p>
                    )}
                  </div>
                </div>
                {s.state === "uploading" ? (
                  <progress
                    aria-label={t("self.uploading")}
                    max={100}
                    value={progress}
                  />
                ) : (
                  s.state !== "validating" && (
                    <div className="flex flex-wrap gap-2">
                      {s.state === "failed" && (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy || !!step}
                          onClick={() => begin(s.id)}
                        >
                          {t("self.retry")}
                        </Button>
                      )}
                      {deleting === s.id ? (
                        <>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => setDeleting(undefined)}
                          >
                            {t("self.cancel")}
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => {
                              update((old) => ({
                                ...old,
                                snapshots: old.snapshots.filter(
                                  (item) =>
                                    item.id !== s.id || item.referenced_by > 0,
                                ),
                              }));
                              setDeleting(undefined);
                            }}
                          >
                            {t("self.confirm")}
                          </Button>
                        </>
                      ) : (
                        <Button
                          size="sm"
                          variant="danger-outline"
                          disabled={s.referenced_by > 0 || busy || !!step}
                          onClick={() => setDeleting(s.id)}
                        >
                          {t("self.delete")}
                        </Button>
                      )}
                    </div>
                  )
                )}
              </div>
              {!!s.errors.length && (
                <div
                  role="alert"
                  className="max-h-60 overflow-auto text-style-body text-color-danger"
                >
                  {s.errors.map((e, i) => (
                    <p key={i}>
                      {t("self.row", { value: number(e.row) })} · {e.column} ·{" "}
                      {t("self.hints." + e.code, { defaultValue: e.message })}
                    </p>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

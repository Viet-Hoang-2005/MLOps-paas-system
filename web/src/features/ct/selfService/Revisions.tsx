import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { get, set } from "react-hook-form";
import { useSearchParams } from "react-router-dom";
import { useProjectVersions } from "@/features/evolution/hooks/useProjectVersions";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { CtContent } from "@/features/ct/components/CtContent";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Button } from "@/shared/components/ui/Button";
import { Badge } from "@/shared/components/ui/Badge";
import { Card } from "@/shared/components/ui/Card";
import { Input } from "@/shared/components/ui/Input";
import { TextArea } from "@/shared/components/ui/TextArea";
import { Select } from "@/shared/components/ui/Select";
import { Callout } from "@/shared/components/feedback/Callout";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Table } from "@/shared/components/data-display/Table";
import { requestIssues, selfServiceApi, versionConflict } from "./api";
import { matrixApi } from "./matrixApi";
import { choices, groups, parsePolicy } from "./policy";
import type {
  ConfigRevision,
  ConfigValidateResponse,
  DatasetView,
  Issue,
  PolicyDocument,
} from "./types";

function print(doc: PolicyDocument) {
  return JSON.stringify(doc, null, 2);
}

export function Revisions({
  projectId,
  revisions,
  snapshots,
  canComputeBaseline,
}: {
  projectId: string;
  revisions: ConfigRevision[];
  snapshots: DatasetView[];
  canComputeBaseline: boolean;
}) {
  const { t, date, number } = useCtFormatters();
  const client = useQueryClient();
  const [params] = useSearchParams();
  const versions = useProjectVersions(projectId);
  const [selected, select] = useState<ConfigRevision | undefined>(
    () =>
      revisions.find(({ id }) => id === params.get("revision")) ?? revisions[0],
  );
  const [text, setText] = useState(selected ? print(selected.document) : "");
  const [json, setJson] = useState(false);
  const [validation, setValidation] = useState<ConfigValidateResponse>();
  const [conflict, setConflict] = useState(false);
  const [compare, setCompare] = useState("");
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState<PolicyDocument>();
  const [busy, setBusy] = useState(false);
  const [liveConfirm, setLiveConfirm] = useState<"activate" | "deactivate" | null>(
    null,
  );
  const [error, setError] = useState("");
  const [issues, setIssues] = useState<Issue[]>([]);
  const saveIntent = useRef<{ body: string; key: string }>(null);
  const liveQuery = useQuery({
    queryKey: ctQueryKeys.liveStatus(projectId),
    queryFn: ({ signal }) => selfServiceApi.liveStatus(projectId, signal),
    enabled: !!projectId,
    retry: false,
  });
  const templatesQuery = useQuery({
    queryKey: ctQueryKeys.templates(projectId),
    queryFn: ({ signal }) => matrixApi.templates(projectId, signal),
    enabled: !!projectId,
    retry: false,
  });
  const [selectedTemplateId, setSelectedTemplateId] = useState("b4-default");
  const live = liveQuery.data;
  const doc = parsePolicy(text);
  const locked = selected?.immutable;
  const dirty = selected && print(selected.document) !== text;
  const prior = revisions.filter((r) => r.id !== selected?.id);
  const from = prior.find((r) => r.id === compare);
  const errors = validation?.errors.length ? validation.errors : issues;
  const compared = useQuery({
    queryKey: ctQueryKeys.revisionDiff(projectId, compare, selected?.id ?? ""),
    queryFn: ({ signal }) =>
      selfServiceApi.diff(projectId, compare, selected!.id, signal),
    enabled: !!from && !!selected?.version,
  });

  function load(revision: ConfigRevision) {
    select(revision);
    setText(print(revision.document));
    setValidation(undefined);
    setConflict(false);
    setCompare("");
    setJson(false);
    setImported(undefined);
    setImporting(false);
    setError("");
    setIssues([]);
  }
  function edit(next: string) {
    setText(next);
    setValidation(undefined);
    setCompare("");
    setError("");
    setIssues([]);
  }
  function draft(document: PolicyDocument, parent: string | null = null) {
    const now = new Date().toISOString();
    load({
      id: crypto.randomUUID(),
      project_id: projectId,
      version: 0,
      revision: Math.max(0, ...revisions.map((r) => r.revision)) + 1,
      state: "draft",
      parent_revision_id: parent,
      document,
      baseline: "not_started",
      immutable: false,
      checksum: null,
      created_at: now,
      updated_at: now,
      published_at: null,
    });
  }
  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setIssues([]);
    setError("");
    try {
      await action();
    } catch (failure) {
      setConflict(versionConflict(failure));
      setIssues(requestIssues(failure));
      setError(getApiErrorMessage(failure, t("self.error")));
    } finally {
      setBusy(false);
    }
  }
  async function updateRevision(row: ConfigRevision) {
    select(row);
    setText(print(row.document));
    setImported(undefined);
    await client.invalidateQueries({
      queryKey: ctQueryKeys.revisions(projectId),
    });
  }
  function save(state: "draft" | "validated" | "published") {
    if (!selected || locked || !doc || busy || conflict) return;
    void perform(async () => {
      setValidation(undefined);
      if (state === "published") {
        await updateRevision(
          await selfServiceApi.revisionCommand(projectId, selected, "publish"),
        );
        setValidation(undefined);
        return;
      }
      if (state === "validated") {
        const result = await selfServiceApi.validate(projectId, doc);
        setValidation(result);
        if (!result.valid) return;
      }
      const body = JSON.stringify([selected.id, selected.version, doc]);
      if (saveIntent.current?.body !== body) {
        saveIntent.current = { body, key: crypto.randomUUID() };
      }
      const { key } = saveIntent.current;
      const saved = selected.version
        ? dirty
          ? await selfServiceApi.update(
              projectId,
              selected.id,
              doc,
              selected.version,
              key,
            )
          : selected
        : imported
          ? await selfServiceApi.import(
              projectId,
              { ...doc, bindings: imported.bindings },
              doc.bindings,
              key,
            )
          : await selfServiceApi.draft(
              projectId,
              doc,
              selected.parent_revision_id,
              key,
            );
      await updateRevision(saved);
      if (state === "validated") {
        await updateRevision(
          await selfServiceApi.revisionCommand(projectId, saved, "validate"),
        );
      }
    });
  }
  function exportPolicy(row: ConfigRevision) {
    void perform(async () => {
      const value = await selfServiceApi.export(projectId, row.id);
      const link = document.createElement("a");
      link.download = `ct-b4-${row.revision}.json`;
      link.href =
        "data:application/json;charset=utf-8," +
        encodeURIComponent(print(value));
      link.click();
    });
  }
  function field(path: string) {
    if (!doc) return null;
    const value = get(doc, path);
    const pointer = "/" + path.replaceAll(".", "/");
    const error = errors.find((e) =>
      [
        pointer,
        "/document" + pointer,
        pointer.replace("/bindings/", "/remap/"),
      ].includes(e.path),
    )?.message;
    const key = "self.params." + path.replaceAll(".", "_");
    const label = t(key + ".name"),
      hint = t(key + ".hint");
    const options =
      {
        "bindings.champion_version_id": (versions.data ?? [])
          .filter((row) => !row.deletion_requested)
          .map((row) => ({ value: row.id, label: row.version })),
        "bindings.dataset_id": snapshots
          .filter((row) => row.state === "ready")
          .map((row) => ({
            value: row.id,
            label: row.title + " · " + row.id.slice(0, 8),
          })),
        "bindings.recipe_id": value
          ? [{ value: String(value), label: String(value) }]
          : [],
      }[path] ??
      choices[path as keyof typeof choices]?.map((value) => ({
        value,
        label: t("self.options." + value),
      }));
    function change(value: unknown) {
      const next = JSON.parse(text);
      set(next, path, value);
      edit(print(next));
    }
    if (options)
      return (
        <Select
          key={path}
          label={label}
          hint={
            error ? (
              <span role="alert" className="text-color-danger">
                {error}
              </span>
            ) : (
              hint
            )
          }
          disabled={locked || busy}
          placeholder={t("self.choose")}
          options={
            path.startsWith("bindings.")
              ? [{ value: "", label: t("self.unbound") }, ...options]
              : options
          }
          value={typeof value === "string" ? value : ""}
          onChange={(next) =>
            change(path.startsWith("bindings.") && !next ? null : next)
          }
        />
      );
    const numeric = ![
      "title",
      "description",
      "run_limits.deadline_at",
    ].includes(path);
    return (
      <Input
        key={path}
        className="h-12"
        label={label}
        helperText={hint}
        disabled={locked || busy}
        error={error}
        type={numeric ? "number" : "text"}
        step={numeric ? "any" : undefined}
        value={
          typeof value === "number" || typeof value === "string" ? value : ""
        }
        onChange={(e) =>
          change(
            numeric
              ? e.target.value === ""
                ? undefined
                : e.target.valueAsNumber
              : path === "run_limits.deadline_at"
                ? e.target.value || null
                : e.target.value,
          )
        }
      />
    );
  }
  function revisionLabel(r: ConfigRevision) {
    return (
      "#" +
      number(r.revision) +
      " · " +
      t("self." + r.state) +
      " · " +
      date(r.updated_at)
    );
  }
  const controls = "flex flex-wrap items-center gap-2";
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-style-section-title">{t("self.policy")}</h2>
        <div className={controls}>
          {templatesQuery.data && templatesQuery.data.templates.length > 0 && (
            <Select
              aria-label={t("r3.templateSelect")}
              value={selectedTemplateId}
              onChange={setSelectedTemplateId}
              options={templatesQuery.data.templates.map((tpl) => ({
                value: tpl.id,
                label: tpl.name,
              }))}
            />
          )}
          <Button
            size="md"
            variant="secondary"
            onClick={() => setImporting(!importing)}
          >
            {t("self.import")}
          </Button>
          <Button
            size="md"
            onClick={() =>
              void perform(async () => {
                const chosen = templatesQuery.data?.templates.find(
                  (tpl) => tpl.id === selectedTemplateId,
                );
                if (chosen) {
                  draft(chosen.document);
                  return;
                }
                draft(await selfServiceApi.template(projectId));
              })
            }
          >
            {t("self.new")}
          </Button>
        </div>
      </div>
      {importing && (
        <ImportPolicy
          onImport={(value) => {
            const bindings = {
              champion_version_id: null,
              dataset_id: null,
              recipe_id: null,
            };
            draft({ ...value, bindings });
            setImported({ ...value, bindings });
          }}
        />
      )}
      {error && !conflict && (
        <Callout role="alert" variant="danger" title={error} />
      )}
      {live && (
        <Card padding="md" className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-style-heading">{t("liveCt.title")}</h3>
              <Badge variant={live.active ? "success" : "neutral"}>
                {t(live.active ? "liveCt.active" : "liveCt.inactive")}
              </Badge>
              {live.active && live.episode_key && (
                <span className="text-style-caption text-color-muted-foreground">
                  {live.episode_key}
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {selected?.state === "published" &&
                selected.document.mode === "live" &&
                selected.baseline === "ready" &&
                (!live.active || live.revision_id !== selected.id) && (
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => setLiveConfirm("activate")}
                  >
                    {t("liveCt.activate")}
                  </Button>
                )}
              {live.active && (
                <Button
                  size="sm"
                  variant="danger-outline"
                  disabled={busy}
                  onClick={() => setLiveConfirm("deactivate")}
                >
                  {t("liveCt.deactivate")}
                </Button>
              )}
            </div>
          </div>
          {live.baseline_stale && (
            <Callout variant="warning" title={t("liveCt.baselineStale")} />
          )}
          {!live.active && live.deactivated_reason === "champion_changed" && (
            <Callout variant="warning" title={t("liveCt.championChanged")} />
          )}
        </Card>
      )}
      {liveConfirm && selected && (
        <ConfirmDialog
          open
          title={t(
            liveConfirm === "activate" ? "liveCt.activate" : "liveCt.deactivate",
          )}
          confirmText={t(
            liveConfirm === "activate" ? "liveCt.activate" : "liveCt.deactivate",
          )}
          description={t(
            liveConfirm === "activate"
              ? "liveCt.confirmActivate"
              : "liveCt.confirmDeactivate",
            { revision: number(selected.revision) },
          )}
          tone={liveConfirm === "deactivate" ? "danger" : "default"}
          onCancel={() => setLiveConfirm(null)}
          onConfirm={() => {
            const action = liveConfirm;
            setLiveConfirm(null);
            void perform(async () => {
              if (action === "activate") {
                await selfServiceApi.activateLive(projectId, selected.id);
              } else {
                await selfServiceApi.deactivateLive(projectId);
              }
              await client.invalidateQueries({
                queryKey: ctQueryKeys.liveStatus(projectId),
              });
            });
          }}
        />
      )}
      {versions.isError && (
        <Callout
          variant="warning"
          title={getApiErrorMessage(versions.error, t("self.error"))}
        />
      )}
      {!selected ? (
        <Placeholder title={t("self.noRevisions")} />
      ) : (
        <>
          <div className="grid items-end gap-3 lg:grid-cols-2">
            <Select
              label={t("self.revision")}
              value={selected.id}
              options={(selected.version
                ? revisions
                : [selected, ...revisions]
              ).map((r) => ({ label: revisionLabel(r), value: r.id }))}
              onChange={(id) => {
                const revision = revisions.find((r) => r.id === id);
                if (revision) load(revision);
              }}
            />
            <div className={controls}>
              {locked && (
                <Button
                  size="md"
                  variant="secondary"
                  onClick={() => draft(selected.document, selected.id)}
                >
                  {t("self.copy")}
                </Button>
              )}
              {!dirty && selected.version > 0 && (
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => exportPolicy(selected)}
                >
                  {t("self.export")}
                </Button>
              )}
              {!!prior.length && selected.version > 0 && !dirty && (
                <Button
                  size="md"
                  variant="secondary"
                  aria-expanded={!!from}
                  onClick={() => setCompare(from ? "" : prior[0].id)}
                >
                  {t("self.compare")}
                </Button>
              )}
            </div>
          </div>
          {from && (
            <>
              <Select
                label={t("self.compareFrom")}
                value={from.id}
                onChange={setCompare}
                options={prior.map((r) => ({
                  label: revisionLabel(r),
                  value: r.id,
                }))}
              />
              <CtContent query={compared}>
                {(diff) => (
                  <Table
                    data={diff.changes}
                    emptyMessage={t("self.identical")}
                    columns={[
                      { header: t("self.parameter"), accessorKey: "path" },
                      {
                        header: t("self.before"),
                        accessorFn: (r) => JSON.stringify(r.before),
                      },
                      {
                        header: t("self.after"),
                        accessorFn: (r) => JSON.stringify(r.after),
                      },
                    ]}
                  />
                )}
              </CtContent>
            </>
          )}
          <Card as="section" className="divide-y divide-border">
            <div className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className={controls}>
                  <Badge
                    variant={
                      locked
                        ? "neutral"
                        : selected.state === "validated" && !dirty
                          ? "success"
                          : "info"
                    }
                  >
                    {t("self." + (dirty ? "draft" : selected.state))}
                  </Badge>
                  <Button
                    size="sm"
                    variant={json ? "ghost" : "secondary"}
                    aria-pressed={!json}
                    disabled={!doc}
                    onClick={() => setJson(false)}
                  >
                    {t("self.form")}
                  </Button>
                  <Button
                    size="sm"
                    variant={json ? "secondary" : "ghost"}
                    aria-pressed={json}
                    onClick={() => setJson(true)}
                  >
                    {t("self.json")}
                  </Button>
                </div>
                {!locked && (
                  <div className={controls}>
                    <Button
                      size="md"
                      variant="secondary"
                      disabled={!doc || conflict}
                      onClick={() => save("draft")}
                    >
                      {t("self.save")}
                    </Button>
                    <Button
                      size="md"
                      variant="secondary"
                      disabled={!doc || conflict}
                      onClick={() => save("validated")}
                    >
                      {t("self.validate")}
                    </Button>
                    <Button
                      size="md"
                      disabled={
                        dirty || selected.state !== "validated" || conflict
                      }
                      onClick={() => save("published")}
                    >
                      {t("self.publish")}
                    </Button>
                  </div>
                )}
              </div>
              <p className="text-style-body text-color-muted-foreground">
                {t(
                  locked
                    ? "self.immutable"
                    : imported
                      ? "self.remap"
                      : "self.b4",
                )}
              </p>
              {conflict && (
                <Callout
                  role="alert"
                  variant="warning"
                  title={t("self.conflict")}
                  action={
                    <Button
                      size="sm"
                      onClick={() =>
                        void perform(async () =>
                          load(
                            await selfServiceApi.revision(
                              projectId,
                              selected.id,
                            ),
                          ),
                        )
                      }
                    >
                      {t("self.reload")}
                    </Button>
                  }
                />
              )}
              {errors.length > 0 && (
                <Callout
                  role="alert"
                  variant="danger"
                  title={t("self.invalid")}
                  description={errors.map((e, i) => (
                    <span className="block break-all" key={i}>
                      {e.path} · {e.message}
                    </span>
                  ))}
                />
              )}
              {validation &&
                (validation.warnings.length > 0 ||
                  validation.blocked.length > 0) && (
                  <Callout
                    variant="warning"
                    title={t("self.validationDetails")}
                    description={[
                      ...validation.warnings.map((issue) => issue.message),
                      ...validation.blocked.map(
                        ({ feature, missing }) =>
                          `${t("self.options." + feature)} · ${missing.join(", ")}`,
                      ),
                    ].map((line, index) => (
                      <span className="block break-words" key={index}>
                        {line}
                      </span>
                    ))}
                  />
                )}
              {locked && (
                <Baseline
                  key={selected.id}
                  projectId={projectId}
                  revision={selected.id}
                  canCompute={canComputeBaseline}
                />
              )}
            </div>
            {json ? (
              <div className="p-4">
                <TextArea
                  label={t("self.policyJson")}
                  className="font-mono text-style-code-sm"
                  rows={22}
                  readOnly={locked || busy}
                  value={text}
                  error={!doc ? t("self.parse") : undefined}
                  onChange={edit}
                />
              </div>
            ) : (
              Object.entries(groups).map(([key, paths]) => (
                <fieldset
                  key={key}
                  className="grid min-w-0 gap-4 p-4 sm:grid-cols-2 xl:grid-cols-3"
                  aria-label={t("self.sections." + key)}
                >
                  <h3 className="col-span-full text-style-heading">
                    {t("self.sections." + key)}
                  </h3>
                  {paths
                    .filter(
                      (path) =>
                        !path.startsWith("label_budget.quota.") ||
                        path.endsWith(".mode") ||
                        doc?.label_budget?.quota?.mode === "manual" ||
                        get(doc ?? {}, path) !== undefined,
                    )
                    .map(field)}
                </fieldset>
              ))
            )}
          </Card>
        </>
      )}
    </fieldset>
  );
}

function Baseline({
  projectId,
  revision,
  canCompute,
}: {
  projectId: string;
  revision: string;
  canCompute: boolean;
}) {
  const { t } = useCtFormatters();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const query = useQuery({
    queryKey: ctQueryKeys.baseline(projectId, revision),
    queryFn: ({ signal }) =>
      selfServiceApi.baseline(projectId, revision, signal),
    refetchInterval: ({ state }) =>
      state.data?.state === "computing" ? 2000 : false,
  });
  async function compute() {
    setBusy(true);
    setError("");
    try {
      await selfServiceApi.computeBaseline(projectId, revision);
      await query.refetch();
    } catch (failure) {
      setError(getApiErrorMessage(failure, t("self.error")));
    } finally {
      setBusy(false);
    }
  }
  return (
    <CtContent query={query}>
      {(baseline) => (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-style-body-strong">{t("self.baseline")}</span>
            <Badge
              variant={
                baseline.state === "ready"
                  ? "success"
                  : baseline.state === "failed"
                    ? "danger"
                    : "neutral"
              }
            >
              {t("self." + baseline.state)}
            </Badge>
            {canCompute &&
              baseline.state !== "computing" &&
              baseline.state !== "ready" && (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => void compute()}
                >
                  {t("self.computeBaseline")}
                </Button>
              )}
          </div>
          {baseline.reason && (
            <p className="break-words text-style-body">{baseline.reason}</p>
          )}
          {error && <Callout role="alert" variant="danger" title={error} />}
        </div>
      )}
    </CtContent>
  );
}

function ImportPolicy({
  onImport,
}: {
  onImport: (value: PolicyDocument) => void;
}) {
  const { t } = useCtFormatters();
  const [value, setValue] = useState("");
  const [error, setError] = useState(false);
  function submit() {
    const doc = parsePolicy(value);
    if (
      doc?.schema_version !== 1 ||
      doc.kind !== "ct.policy" ||
      doc.template !== "b4"
    ) {
      setError(true);
      return;
    }
    onImport(doc);
  }
  return (
    <Card padding="md" className="space-y-3">
      <TextArea
        label={t("self.paste")}
        rows={6}
        maxLength={262144}
        error={error ? t("self.parse") : undefined}
        value={value}
        onChange={setValue}
      />
      <Button size="md" onClick={submit}>
        {t("self.mapImport")}
      </Button>
    </Card>
  );
}

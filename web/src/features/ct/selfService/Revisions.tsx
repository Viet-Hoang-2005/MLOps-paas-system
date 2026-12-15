import { useState } from "react";
import { get, set } from "react-hook-form";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { Button } from "@/shared/components/ui/Button";
import { Badge } from "@/shared/components/ui/Badge";
import { Card } from "@/shared/components/ui/Card";
import { Input } from "@/shared/components/ui/Input";
import { TextArea } from "@/shared/components/ui/TextArea";
import { Select } from "@/shared/components/ui/Select";
import { Callout } from "@/shared/components/feedback/Callout";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Table } from "@/shared/components/data-display/Table";
import { published, type Workspace } from "./fixtures";
import {
  groups,
  optionsFor,
  validate,
  parsePolicy,
  diff,
  portable,
  saveRevision,
} from "./policy";
import type {
  ConfigRevision,
  ConfigValidateResponse,
  PolicyDocument,
} from "./types";

function print(doc: PolicyDocument) {
  return JSON.stringify(doc, null, 2);
}

export function Revisions({
  projectId,
  workspace,
  update,
}: {
  projectId: string;
  workspace: Workspace;
  update: (change: (old: Workspace) => Workspace) => void;
}) {
  const { t, date, number } = useCtFormatters();
  const { revisions } = workspace;
  const [selected, select] = useState<ConfigRevision | undefined>(revisions[0]);
  const [text, setText] = useState(selected ? print(selected.document) : "");
  const [json, setJson] = useState(false);
  const [validation, setValidation] = useState<ConfigValidateResponse>();
  const [conflict, setConflict] = useState(false);
  const [compare, setCompare] = useState("");
  const [importing, setImporting] = useState(false);
  const [remap, setRemap] = useState(false);
  const doc = parsePolicy(text);
  const locked = selected?.immutable;
  const dirty = selected && print(selected.document) !== text;
  const prior = revisions.filter((r) => r.id !== selected?.id);
  const from = prior.find((r) => r.id === compare);
  const errors = validation?.errors ?? [];

  function load(revision: ConfigRevision) {
    select(revision);
    setText(print(revision.document));
    setValidation(undefined);
    setConflict(false);
    setCompare("");
    setJson(false);
    setRemap(false);
    setImporting(false);
  }
  function edit(next: string) {
    setText(next);
    setValidation(undefined);
    setCompare("");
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
  function save(state: "draft" | "validated" | "published") {
    if (!selected || locked || !doc) return;
    const result = validate(doc, workspace);
    setValidation(result);
    if (
      !result.valid &&
      (state !== "draft" || result.errors.some((e) => e.code !== "unbound"))
    )
      return;
    const now = new Date().toISOString();
    const next: ConfigRevision = {
      ...selected,
      version: selected.version + 1,
      document: doc,
      state,
      updated_at: now,
      checksum: state === "draft" ? null : result.checksum,
      immutable: state === "published",
      published_at: state === "published" ? now : null,
    };
    let stale = false;
    update((old) => {
      const saved = saveRevision(old, next, selected.version);
      stale = saved === old;
      return saved;
    });
    if (stale) {
      setConflict(true);
      return;
    }
    select(next);
    setText(print(doc));
    setRemap(false);
  }
  function field(path: string) {
    if (!doc) return null;
    const value = get(doc, path);
    const pointer = "/" + path.replaceAll(".", "/");
    const error = errors.find(
      (e) => e.path === pointer || (e.path && pointer.startsWith(e.path + "/")),
    )?.message;
    const key = "self.params." + path.replaceAll(".", "_");
    const label = t(key + ".name"),
      hint = t(key + ".hint");
    const options = optionsFor(path, workspace);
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
          disabled={locked}
          placeholder={t("self.choose")}
          options={options}
          value={typeof value === "string" ? value : ""}
          onChange={change}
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
        disabled={locked}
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
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-style-section-title">{t("self.policy")}</h2>
        <div className={controls}>
          <Button
            size="md"
            variant="secondary"
            onClick={() => setImporting(!importing)}
          >
            {t("self.import")}
          </Button>
          <Button size="md" onClick={() => draft(published.document)}>
            {t("self.new")}
          </Button>
        </div>
      </div>
      {importing && (
        <ImportPolicy
          onImport={(value) => {
            draft(portable(value));
            setRemap(true);
          }}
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
                <Button asChild variant="secondary" size="md">
                  <a
                    download={"ct-b4-" + selected.revision + ".json"}
                    href={
                      "data:application/json;charset=utf-8," +
                      encodeURIComponent(print(portable(selected.document)))
                    }
                  >
                    {t("self.export")}
                  </a>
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
              <Table
                data={diff(from, selected).changes}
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
                      disabled={!doc}
                      onClick={() => save("draft")}
                    >
                      {t("self.save")}
                    </Button>
                    <Button
                      size="md"
                      variant="secondary"
                      disabled={!doc}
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
                  locked ? "self.immutable" : remap ? "self.remap" : "self.b4",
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
                        load(
                          revisions.find((r) => r.id === selected.id) ??
                            revisions[0],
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
            </div>
            {json ? (
              <div className="p-4">
                <TextArea
                  label={t("self.policyJson")}
                  className="font-mono text-style-code-sm"
                  rows={22}
                  readOnly={locked}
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
    </>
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

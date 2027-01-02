import { Fragment, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { get, set } from "react-hook-form";
import { useBlocker, useSearchParams } from "react-router-dom";
import { useProjectVersions } from "@/features/versions/hooks/useProjectVersions";
import { projectQueryKeys } from "@/features/projects/queryKeys";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { useRecipes } from "@/features/ct/hooks/useCtWorkspaceQueries";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { CtContent } from "@/features/ct/components/CtContent";
import { getApiErrorMessage } from "@/shared/api/errors";
import { EditableResourceName } from "@/shared/components/data-display/EditableResourceName";
import { InfoItem } from "@/shared/components/data-display/InfoItem";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Title } from "@/shared/components/layout/Title";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { CollapsibleSection } from "@/shared/components/ui/CollapsibleSection";
import { Divider } from "@/shared/components/ui/Divider";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import {
  defaultDisplayName,
  formatResourceLabel,
  shortenResourceId,
} from "@/shared/lib/resourceName";
import { toast } from "@/shared/lib/toastStore";
import { Input } from "@/shared/components/ui/Input";
import { SegmentedControl } from "@/shared/components/ui/SegmentedControl";
import { Select } from "@/shared/components/ui/Select";
import { TextArea } from "@/shared/components/ui/TextArea";
import { CodeBlock } from "@/shared/components/viewers/CodeBlock";
import {
  requestIssues,
  ctWorkspaceApi,
  versionConflict,
} from "@/features/ct/api/ctWorkspaceApi";
import { ImportPolicyDialog } from "./ImportPolicyDialog";
import { matrixApi } from "@/features/ct/api/matrixApi";
import { choices, groups, parsePolicy } from "@/features/ct/lib/policy";
import { PolicyDiffPanel } from "./PolicyDiffPanel";
import type {
  ConfigRevision,
  ConfigValidateResponse,
  DatasetView,
  Issue,
  PolicyDocument,
} from "@/features/ct/workspaceTypes";
import { Copy, FileDown } from "lucide-react";

const ESSENTIAL_GROUPS = ["general", "bindings", "window", "cutover"] as const;
const ADVANCED_GROUPS = [
  "audit",
  "thresholds",
  "labels",
  "compute",
  "retrain",
  "gate",
] as const;

function print(doc: PolicyDocument) {
  return JSON.stringify(doc, null, 2);
}

export function Revisions({
  projectId,
  revisions,
  snapshots,
  snapshotsLoading = false,
  canComputeBaseline,
  canAutoCutover,
  defaultMode,
}: {
  projectId: string;
  revisions: ConfigRevision[];
  snapshots: DatasetView[];
  snapshotsLoading?: boolean;
  canComputeBaseline: boolean;
  canAutoCutover?: boolean;
  defaultMode?: "live" | "replay";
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
  const [modeView, setModeView] = useState<"form" | "json">("form");
  const [validation, setValidation] = useState<ConfigValidateResponse>();
  const [conflict, setConflict] = useState(false);
  const [compare, setCompare] = useState("");
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState<PolicyDocument>();
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [confirmDeleteDraft, setConfirmDeleteDraft] = useState(false);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const busy = pendingAction !== null;
  const [error, setError] = useState("");
  const [issues, setIssues] = useState<Issue[]>([]);
  const saveIntent = useRef<{ body: string; key: string }>(null);
  const liveRevision = useRef<{ projectId: string; revision: string | null }>(
    null,
  );
  const liveQuery = useQuery({
    queryKey: ctQueryKeys.liveStatus(projectId),
    queryFn: ({ signal }) => ctWorkspaceApi.liveStatus(projectId, signal),
    enabled: !!projectId,
    retry: false,
    refetchInterval: (query) => (query.state.data?.active ? 5000 : false),
  });
  const templatesQuery = useQuery({
    queryKey: ctQueryKeys.templates(projectId),
    queryFn: ({ signal }) => matrixApi.templates(projectId, signal),
    enabled: !!projectId,
    retry: false,
  });
  const recipesQuery = useRecipes(projectId, true);
  const [selectedTemplateId, setSelectedTemplateId] = useState("b4-default");
  const live = liveQuery.data;
  useEffect(() => {
    if (!live) return;
    const previous = liveRevision.current;
    liveRevision.current = { projectId, revision: live.revision_id };
    if (
      previous?.projectId === projectId &&
      previous.revision !== live.revision_id
    ) {
      void client.invalidateQueries({
        queryKey: ctQueryKeys.revisions(projectId),
      });
      void client.invalidateQueries({ queryKey: ctQueryKeys.setup(projectId) });
      void client.invalidateQueries({
        queryKey: projectQueryKeys.detail(projectId),
      });
    }
  }, [client, live, projectId]);
  const doc = parsePolicy(text);
  const locked = selected?.immutable;
  const dirty = Boolean(selected && !locked && print(selected.document) !== text);
  const allowLeaveRef = useRef(false);
  const blocker = useBlocker(() => dirty && !allowLeaveRef.current);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    if (!dirty) allowLeaveRef.current = false;
  }, [dirty]);
  const prior = revisions.filter((r) => r.id !== selected?.id);
  const from = prior.find((r) => r.id === compare);
  const errors = validation?.errors.length ? validation.errors : issues;
  const advancedPaths = new Set<string>(
    ADVANCED_GROUPS.flatMap((key) => groups[key]),
  );
  const hasAdvancedError = errors.some((issue) => {
    const clean = issue.path
      .replace(/^\/document/, "")
      .replace(/^\/+/, "")
      .replaceAll("/", ".");
    return advancedPaths.has(clean);
  });

  function load(revision: ConfigRevision) {
    select(revision);
    setText(print(revision.document));
    setValidation(undefined);
    setConflict(false);
    setCompare("");
    setModeView("form");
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
  async function perform(action: () => Promise<void>, kind = "other") {
    setPendingAction(kind);
    setIssues([]);
    setError("");
    try {
      await action();
    } catch (failure) {
      setConflict(versionConflict(failure));
      setIssues(requestIssues(failure));
      setError(getApiErrorMessage(failure, t("self.error")));
    } finally {
      setPendingAction(null);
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
          await ctWorkspaceApi.revisionCommand(projectId, selected, "publish"),
        );
        setValidation(undefined);
        setConfirmPublish(false);
        return;
      }
      if (state === "validated") {
        const result = await ctWorkspaceApi.validate(projectId, doc);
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
          ? await ctWorkspaceApi.update(
              projectId,
              selected.id,
              doc,
              selected.version,
              key,
            )
          : selected
        : imported
          ? await ctWorkspaceApi.import(
              projectId,
              { ...doc, bindings: imported.bindings },
              doc.bindings,
              key,
            )
          : await ctWorkspaceApi.draft(
              projectId,
              doc,
              selected.parent_revision_id,
              key,
            );
      await updateRevision(saved);
      if (state === "validated") {
        await updateRevision(
          await ctWorkspaceApi.revisionCommand(projectId, saved, "validate"),
        );
      }
    }, state);
  }
  function removeDraft() {
    if (!selected || !selected.version || locked || busy) return;
    const targetId = selected.id;
    void perform(async () => {
      await ctWorkspaceApi.deleteRevision(projectId, targetId);
      setConfirmDeleteDraft(false);
      const remaining = revisions.filter((row) => row.id !== targetId);
      if (remaining[0]) {
        load(remaining[0]);
      } else {
        select(undefined);
        setText("");
      }
      await client.invalidateQueries({
        queryKey: ctQueryKeys.revisions(projectId),
      });
    }, "delete");
  }
  function exportPolicy(row: ConfigRevision) {
    void perform(async () => {
      const value = await ctWorkspaceApi.export(projectId, row.id);
      const link = document.createElement("a");
      link.download = `ct-b4-${row.revision}.json`;
      link.href =
        "data:application/json;charset=utf-8," +
        encodeURIComponent(print(value));
      link.click();
    });
  }

  function renderField(path: string) {
    if (!doc) return null;
    const value = get(doc, path);
    const pointer = "/" + path.replaceAll(".", "/");
    const fieldErr = errors.find((e) =>
      [
        pointer,
        "/document" + pointer,
        pointer.replace("/bindings/", "/remap/"),
      ].includes(e.path),
    )?.message;
    const key = "self.params." + path.replaceAll(".", "_");
    const label = t(key + ".name");
    const hint = t(key + ".hint");
    const options =
      {
        "bindings.champion_version_id": (versions.data ?? [])
          .filter((row) => !row.deletion_requested)
          .map((row) => ({ value: row.id, label: row.version })),
        "bindings.dataset_id": snapshots
          .filter((row) => row.state === "ready")
          .map((row) => ({
            value: row.id,
            label: formatResourceLabel(row.display_name ?? row.title, row.id),
          })),
        "bindings.recipe_id": (() => {
          const list = recipesQuery.data?.recipes ?? [];
          const mapped = list.map((item) => ({
            value: item.id,
            label: formatResourceLabel(
              item.display_name ?? item.document.title,
              item.id,
            ),
          }));
          if (value && !list.some((item) => item.id === String(value))) {
            mapped.unshift({
              value: String(value),
              label: shortenResourceId(String(value)),
            });
          }
          return mapped;
        })(),
      }[path] ??
      choices[path as keyof typeof choices]
        ?.filter(
          (choice) =>
            path !== "cutover.mode" ||
            choice !== "automatic" ||
            choice === value ||
            (doc?.mode === "live" && canAutoCutover),
        )
        .map((choiceVal) => ({
          value: choiceVal,
          label: t("self.options." + choiceVal),
        }));
    function change(nextVal: unknown) {
      const next = JSON.parse(text);
      set(next, path, nextVal);
      edit(print(next));
    }
    if (options) {
      return (
        <Select
          key={path}
          size="lg"
          label={label}
          hint={
            fieldErr ? (
              <span role="alert" className="text-color-danger">
                {fieldErr}
              </span>
            ) : path === "bindings.dataset_id" && snapshotsLoading ? (
              t("self.loading")
            ) : (
              hint
            )
          }
          disabled={
            locked ||
            busy ||
            (path === "bindings.dataset_id" && snapshotsLoading)
          }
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
    }
    const numeric = ![
      "title",
      "description",
      "run_limits.deadline_at",
    ].includes(path);
    return (
      <Input
        key={path}
        size="lg"
        label={label}
        helperText={hint}
        disabled={locked || busy}
        error={fieldErr}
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

  function renderGroup(groupKey: keyof typeof groups) {
    const paths = groups[groupKey].filter(
      (path) =>
        !path.startsWith("label_budget.quota.") ||
        path.endsWith(".mode") ||
        doc?.label_budget?.quota?.mode === "manual" ||
        get(doc ?? {}, path) !== undefined,
    );
    return (
      <fieldset
        key={groupKey}
        className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-3"
        aria-label={t("self.sections." + groupKey)}
      >
        <Title
          className="col-span-full"
          title={t("self.sections." + groupKey)}
          description={t("self.sectionDescriptions." + groupKey)}
        />
        {paths.map(renderField)}
      </fieldset>
    );
  }

  function revisionLabel(r: ConfigRevision) {
    const labelName = formatResourceLabel(
      r.display_name ?? r.document.title,
      r.id,
    );
    return (
      "#" +
      number(r.revision) +
      " · " +
      labelName +
      " · " +
      t("self." + r.state) +
      " · " +
      date(r.updated_at)
    );
  }

  const needsSave = Boolean(selected && (!selected.version || dirty));
  const needsValidate = Boolean(
    selected && !needsSave && selected.state === "draft",
  );
  const canPublish = Boolean(
    selected && !needsSave && selected.state === "validated" && !conflict,
  );
  const canDeleteDraft = Boolean(selected && selected.version && !locked);

  return (
    <fieldset disabled={busy} className="flex flex-col min-w-0 gap-section">
      <Title
        title={t("self.policy")}
        description={t("self.policyDescription")}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {templatesQuery.data &&
              templatesQuery.data.templates.length > 0 && (
                <div className="w-full sm:w-56">
                  <Select
                    size="md"
                    aria-label={t("r3.templateSelect")}
                    value={selectedTemplateId}
                    onChange={setSelectedTemplateId}
                    options={templatesQuery.data.templates.map((tpl) => ({
                      value: tpl.id,
                      label: tpl.name,
                    }))}
                  />
                </div>
              )}
            <Button
              size="md"
              variant="secondary"
              onClick={() => setImporting(true)}
            >
              {t("self.import")}
            </Button>
            <Button
              size="md"
              loading={pendingAction === "new"}
              onClick={() =>
                void perform(async () => {
                  const chosen = templatesQuery.data?.templates.find(
                    (tpl) => tpl.id === selectedTemplateId,
                  );
                  const baseDoc = chosen
                    ? chosen.document
                    : await ctWorkspaceApi.template(projectId);
                  draft({ ...baseDoc, mode: defaultMode ?? baseDoc.mode });
                }, "new")
              }
            >
              {t("self.new")}
            </Button>
          </div>
        }
      />

      {importing && (
        <ImportPolicyDialog
          onClose={() => setImporting(false)}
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

      {error && !conflict && !selected && (
        <Callout role="alert" variant="danger" title={error} />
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
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1">
              <Select
                size="lg"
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
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {locked && (
                <Button
                  icon={<Copy className="h-4 w-4" />}
                  variant="secondary"
                  onClick={() => draft(selected.document, selected.id)}
                >
                  {t("self.copy")}
                </Button>
              )}
              {!dirty && selected.version > 0 && (
                <Button
                  variant="secondary"
                  icon={<FileDown className="h-4 w-4" />}
                  onClick={() => exportPolicy(selected)}
                >
                  {t("self.export")}
                </Button>
              )}
              {!!prior.length && selected.version > 0 && !dirty && (
                <Button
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
            <PolicyDiffPanel
              projectId={projectId}
              selectedId={selected.id}
              fromId={from.id}
              prior={prior}
              revisionLabel={revisionLabel}
              onSelectFrom={setCompare}
            />
          )}

          <Card as="section" padding="none" className="divide-y divide-border">
            <div className="flex flex-col gap-group p-section">
              <Title
                title={
                  <span className="inline-flex flex-wrap items-center gap-2">
                    {selected.version > 0 ? (
                      <>
                        <EditableResourceName
                          name={
                            selected.display_name ||
                            defaultDisplayName("config", selected.id)
                          }
                          isDefaultName={
                            selected.is_default_name ?? !selected.display_name
                          }
                          textClassName="text-style-section-title text-color-foreground"
                          onSave={async (nextName) => {
                            const updated = await ctWorkspaceApi.renameRevision(
                              projectId,
                              selected.id,
                              nextName,
                            );
                            select(updated);
                            await Promise.all([
                              client.invalidateQueries({
                                queryKey: ctQueryKeys.revisions(projectId),
                              }),
                              client.invalidateQueries({
                                queryKey: ctQueryKeys.liveStatus(projectId),
                              }),
                            ]);
                            toast.success(t("fields.revisionNameUpdated"));
                          }}
                        />
                        <ResourceId value={selected.id} maxLength={8} />
                      </>
                    ) : (
                      <span>{doc?.title || selected.document.title}</span>
                    )}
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
                  </span>
                }
                description={t(
                  locked
                    ? "self.immutable"
                    : imported
                      ? "self.remap"
                      : "self.b4",
                )}
                action={
                  <SegmentedControl
                    value={modeView}
                    onChange={setModeView}
                    options={[
                      {
                        value: "form",
                        label: t("self.form"),
                        disabled: !doc,
                      },
                      { value: "json", label: t("self.json") },
                    ]}
                  />
                }
              />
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
                            await ctWorkspaceApi.revision(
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
                    <span className="block wrap-anywhere" key={i}>
                      {e.path} · {e.message}
                    </span>
                  ))}
                />
              )}
            </div>

            {modeView === "json" ? (
              <div className="p-section">
                {locked ? (
                  <CodeBlock copyValue={text}>{text}</CodeBlock>
                ) : (
                  <TextArea
                    label={t("self.policyJson")}
                    className="font-mono text-style-code-sm"
                    rows={20}
                    readOnly={busy}
                    value={text}
                    error={!doc ? t("self.parse") : undefined}
                    onChange={edit}
                  />
                )}
              </div>
            ) : (
              <div className="p-section">
                <CollapsibleSection
                  key={`${selected.id}-${locked ? "locked" : "draft"}`}
                  title={t("ui.policyDetails")}
                  defaultOpen={!locked || errors.length > 0 || hasAdvancedError}
                  contentClassName="flex flex-col gap-page"
                >
                  {[...ESSENTIAL_GROUPS, ...ADVANCED_GROUPS].map(
                    (key, index) => (
                      <Fragment key={key}>
                        {index > 0 && <Divider />}
                        {renderGroup(key)}
                      </Fragment>
                    ),
                  )}
                </CollapsibleSection>
              </div>
            )}

            {validation &&
              (validation.warnings.length > 0 ||
                validation.blocked.length > 0) && (
                <div className="p-section">
                  <Callout
                    variant="info"
                    title={t("self.validationDetails")}
                    description={[
                      ...validation.warnings.map((issue) => issue.message),
                      ...validation.blocked.map(
                        ({ feature, missing }) =>
                          `${t("self.options." + feature)} · ${missing.join(", ")}`,
                      ),
                    ].map((line, index) => (
                      <span className="block wrap-anywhere" key={index}>
                        {line}
                      </span>
                    ))}
                  />
                </div>
              )}

            {error && !conflict && (
              <div className="px-section pt-section">
                <Callout role="alert" variant="danger" title={error} />
              </div>
            )}
            {!locked && (
              <div className="flex flex-col gap-3 p-section">
                <Callout
                  role="status"
                  variant="info"
                  description={
                    needsSave
                      ? t("ui.draftStepSave")
                      : needsValidate
                        ? t("ui.draftStepValidate")
                        : t("ui.draftStepPublish")
                  }
                />
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {canDeleteDraft && (
                    <Button
                      size="md"
                      variant="danger"
                      loading={pendingAction === "delete"}
                      disabled={busy}
                      onClick={() => setConfirmDeleteDraft(true)}
                    >
                      {t("ui.deleteDraft")}
                    </Button>
                  )}
                  {needsSave ? (
                    <Button
                      size="md"
                      loading={pendingAction === "draft"}
                      disabled={!doc || conflict}
                      onClick={() => save("draft")}
                    >
                      {t("self.save")}
                    </Button>
                  ) : needsValidate ? (
                    <Button
                      size="md"
                      loading={pendingAction === "validated"}
                      disabled={!doc || conflict}
                      onClick={() => save("validated")}
                    >
                      {t("self.validate")}
                    </Button>
                  ) : (
                    <Button
                      size="md"
                      loading={pendingAction === "published"}
                      disabled={!canPublish}
                      onClick={() => setConfirmPublish(true)}
                    >
                      {t("self.publish")}
                    </Button>
                  )}
                </div>
              </div>
            )}
            {locked && (
              <div className="p-section">
                <Baseline
                  key={selected.id}
                  projectId={projectId}
                  revision={selected.id}
                  canCompute={canComputeBaseline}
                />
              </div>
            )}
          </Card>

          <ConfirmDialog
            open={confirmPublish}
            title={t("ui.confirmPublishTitle")}
            description={t("ui.confirmPublishDescription")}
            confirmText={t("self.publish")}
            loading={pendingAction === "published"}
            onCancel={() => {
              if (!busy) setConfirmPublish(false);
            }}
            onConfirm={() => {
              if (!busy) save("published");
            }}
          />
          <ConfirmDialog
            open={confirmDeleteDraft}
            tone="danger"
            title={t("ui.confirmDeleteDraftTitle")}
            description={t("ui.confirmDeleteDraftDescription")}
            confirmText={t("ui.deleteDraft")}
            loading={pendingAction === "delete"}
            onCancel={() => {
              if (!busy) setConfirmDeleteDraft(false);
            }}
            onConfirm={() => {
              if (!busy) removeDraft();
            }}
          />
          <ConfirmDialog
            open={blocker.state === "blocked"}
            tone="danger"
            title={t("fields.unsavedChanges", { ns: "common" })}
            description={t("ui.discardPolicyChanges")}
            confirmText={t("self.replayConsole.leave")}
            onCancel={() => {
              if (blocker.state === "blocked") blocker.reset();
            }}
            onConfirm={() => {
              allowLeaveRef.current = true;
              if (blocker.state === "blocked") blocker.proceed();
            }}
          />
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
  const { t, number, percent } = useCtFormatters();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const previousState = useRef<string | undefined>(undefined);
  const query = useQuery({
    queryKey: ctQueryKeys.baseline(projectId, revision),
    queryFn: ({ signal }) =>
      ctWorkspaceApi.baseline(projectId, revision, signal),
    refetchInterval: ({ state }) =>
      state.data?.state === "computing" ? 2000 : false,
  });

  useEffect(() => {
    const nextState = query.data?.state;
    if (!nextState) return;
    if (previousState.current && previousState.current !== nextState) {
      void client.invalidateQueries({
        queryKey: ctQueryKeys.revisions(projectId),
      });
    }
    previousState.current = nextState;
  }, [client, projectId, query.data?.state]);

  async function compute() {
    setBusy(true);
    setError("");
    try {
      await ctWorkspaceApi.computeBaseline(projectId, revision);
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
        <Card as="section" padding="md" gap="group">
          <Title
            title={
              <span className="inline-flex flex-wrap items-center gap-2">
                {baseline.id ? (
                  <>
                    <EditableResourceName
                      name={
                        baseline.display_name ||
                        defaultDisplayName("baseline", baseline.id)
                      }
                      isDefaultName={
                        baseline.is_default_name ?? !baseline.display_name
                      }
                      textClassName="text-style-section-title text-color-foreground"
                      onSave={async (nextName) => {
                        await ctWorkspaceApi.renameBaseline(
                          projectId,
                          revision,
                          baseline.id!,
                          nextName,
                        );
                        await query.refetch();
                        toast.success(t("fields.baselineNameUpdated"));
                      }}
                    />
                    <ResourceId value={baseline.id} maxLength={8} />
                  </>
                ) : (
                  <span>{t("self.baseline")}</span>
                )}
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
              </span>
            }
            description={t("ui.baselineDescription")}
            action={
              canCompute &&
              baseline.state !== "computing" &&
              baseline.state !== "ready" ? (
                <Button
                  size="md"
                  loading={busy}
                  disabled={busy}
                  onClick={() => void compute()}
                >
                  {t("self.computeBaseline")}
                </Button>
              ) : undefined
            }
          />
          {baseline.state === "computing" && (
            <div className="border-t border-border py-4">
              <Loading
                size="md"
                text={t("ui.baselineComputingText")}
                description={t("ui.baselineComputingDescription")}
              />
            </div>
          )}
          {baseline.reason && (
            <p className="wrap-anywhere text-style-body text-color-muted-foreground">
              {baseline.reason}
            </p>
          )}
          {baseline.state === "ready" && baseline.result && (
            <div className="grid gap-4 border-t border-border pt-3 sm:grid-cols-3">
              <InfoItem
                label={t("ui.atcThreshold")}
                value={
                  baseline.result.atc_threshold !== undefined
                    ? baseline.result.atc_threshold.toFixed(6)
                    : "—"
                }
              />
              <InfoItem
                label={t("ui.referenceErrors")}
                value={
                  baseline.result.reference_errors
                    ? `${number(baseline.result.reference_errors.errors)} / ${number(baseline.result.reference_errors.rows)}${
                        baseline.result.reference_errors.rows > 0
                          ? ` (${percent(baseline.result.reference_errors.errors / baseline.result.reference_errors.rows)})`
                          : ""
                      }`
                    : "—"
                }
              />
              <InfoItem
                label={t("ui.baselineSha256")}
                value={<ResourceId value={baseline.result.sha256} />}
              />
            </div>
          )}
          {error && <Callout role="alert" variant="danger" title={error} />}
        </Card>
      )}
    </CtContent>
  );
}

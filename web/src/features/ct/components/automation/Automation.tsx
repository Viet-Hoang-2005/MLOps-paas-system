import { useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { routes } from "@/app/router/paths";
import { useBuildTrainingSources } from "@/features/training/hooks/useBuildTrainingSources";
import { trainingInputOptions } from "@/features/training/queryOptions";
import { EditableResourceName } from "@/shared/components/data-display/EditableResourceName";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { CtContent } from "@/features/ct/components/CtContent";
import { useCtFormatters } from "@/features/ct/hooks/useCtFormatters";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { useRecipes } from "@/features/ct/hooks/useCtWorkspaceQueries";
import { getApiErrorMessage } from "@/shared/api/errors";
import { ConfirmDialog } from "@/shared/components/dialogs/ConfirmDialog";
import { Callout } from "@/shared/components/feedback/Callout";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { Stack } from "@/shared/components/layout/Stack";
import { Title } from "@/shared/components/layout/Title";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import {
  defaultDisplayName,
  formatResourceLabel,
} from "@/shared/lib/resourceName";
import { toast } from "@/shared/lib/toastStore";
import { Card } from "@/shared/components/ui/Card";
import { Select } from "@/shared/components/ui/Select";
import {
  requestIssues,
  ctWorkspaceApi,
} from "@/features/ct/api/ctWorkspaceApi";
import { automationApi } from "@/features/ct/api/automationApi";
import { GateFields, RecipeFields } from "./RecipeFields";
import type {
  ConfigRevision,
  DatasetView,
  Issue,
  RecipeDocument,
} from "@/features/ct/workspaceTypes";

const snapshotRecipe: RecipeDocument = {
  kind: "training.recipe",
  schema_version: 1,
  title: "",
  flavor: "sklearn",
  algorithm: "",
  workspace: {
    snapshot_id: null,
    entrypoint: "train.py",
    config_file: "config.json",
    requirements_file: "requirements.txt",
    feature_schema_file: "feature_schema.json",
  },
  inputs: [
    { role: "retrain", file_name: "retrain.csv", config_key: "retrain_csv" },
    {
      role: "validation",
      file_name: "validation.csv",
      config_key: "validation_csv",
    },
    {
      role: "calibration",
      file_name: "calibration.csv",
      config_key: "calibration_csv",
    },
    { role: "reference", file_name: "reference.csv", config_key: "report_csv" },
  ],
  outputs: {
    model: "model.joblib",
    input_schema: "input_schema.json",
    label_mapping: "label_mapping.json",
    calibration: "calibration.json",
    metrics: "metrics.json",
  },
  calibration: { method: "platt", score_source: "decision_function" },
  hyperparameters: {},
  resources: { cpu_profile: "medium", max_runtime_seconds: 1800 },
};

export function Automation({
  projectId,
  revisions,
  snapshots,
  canReplay,
  canLive,
  canAutoCutover,
}: {
  projectId: string;
  revisions: ConfigRevision[];
  snapshots: DatasetView[];
  canReplay: boolean;
  canLive: boolean;
  canAutoCutover: boolean;
}) {
  const { t, number } = useCtFormatters();
  const [baseId, setBase] = useState("");
  const readySnapshots = snapshots.filter((item) => item.state === "ready");
  const options = revisions.filter(
    ({ state, document }) =>
      state === "published" &&
      (document.mode === "replay" ? canReplay : canLive) &&
      document.bindings.champion_version_id &&
      readySnapshots.some(({ id }) => id === document.bindings.dataset_id),
  );
  const base = options.find(({ id }) => id === baseId) ?? options[0];
  const canTrial =
    base?.document.mode === "replay" &&
    base.baseline === "ready" &&
    Boolean(base.document.bindings.recipe_id);
  return (
    <Stack as="section" gap="group" className="min-w-0">
      <Title
        title={t("p4.automation")}
        description={t("p4.intro")}
        action={
          base ? (
            <div className="flex flex-wrap items-center gap-2">
              <Select
                size="md"
                aria-label={t("p4.baseRevision")}
                className="w-64 sm:w-72"
                value={base.id}
                onChange={setBase}
                options={options.map(({ id, revision, display_name, document }) => ({
                  value: id,
                  label: `#${number(revision)} · ${formatResourceLabel(display_name ?? document.title, id)}`,
                }))}
              />
              {canTrial && (
                <Button asChild size="md" className="shrink-0">
                  <Link
                    to={`${routes.projectCt(projectId)}?tab=replay&trial_revision=${encodeURIComponent(base.id)}`}
                  >
                    {t("p4.prepareTrial")}
                  </Link>
                </Button>
              )}
            </div>
          ) : undefined
        }
      />
      {readySnapshots.length > 0 ? (
        <>
          {base?.document.mode === "replay" &&
            base.document.bindings.recipe_id &&
            !canTrial && (
              <Callout
                title={t("p4.baselineNeeded")}
                action={
                  <Button asChild variant="secondary">
                    <Link
                      to={`?tab=revisions&revision=${encodeURIComponent(base.id)}`}
                    >
                      {t("tabs.revisions")}
                    </Link>
                  </Button>
                }
              />
            )}
          <AutomationDraft
            key={base?.id ?? "standalone"}
            projectId={projectId}
            base={base}
            readySnapshots={readySnapshots}
            canAutoCutover={canAutoCutover}
          />
        </>
      ) : (
        <Placeholder
          title={t("p4.noDataset")}
          action={
            <Button asChild variant="secondary">
              <Link to="?tab=datasets">{t("tabs.datasets")}</Link>
            </Button>
          }
        />
      )}
    </Stack>
  );
}

function AutomationDraft({
  projectId,
  base,
  readySnapshots,
  canAutoCutover,
}: {
  projectId: string;
  base?: ConfigRevision;
  readySnapshots: DatasetView[];
  canAutoCutover: boolean;
}) {
  const { t } = useCtFormatters();
  const client = useQueryClient();
  const [source, setSource] = useState("snapshot");
  const [selectedDatasetId, setSelectedDatasetId] = useState(
    base?.document.bindings.dataset_id ?? readySnapshots[0]?.id ?? "",
  );
  const [recipe, setRecipe] = useState<RecipeDocument>(() => ({
    ...snapshotRecipe,
  }));
  const [gate, setGate] = useState<ConfigRevision["document"]["gate"] | null>(
    base ? base.document.gate : null,
  );
  const [cutover, setCutover] = useState<
    ConfigRevision["document"]["cutover"]["mode"]
  >(
    base &&
      ((base.document.mode === "live" && canAutoCutover) ||
        base.document.cutover.mode !== "automatic")
      ? base.document.cutover.mode
      : "stop_at_candidate",
  );
  const [busy, setBusy] = useState(false);
  const [validating, setValidating] = useState(false);
  const [dryRunning, setDryRunning] = useState(false);
  const [deletingRecipe, setDeletingRecipe] = useState(false);
  const [confirmDryRun, setConfirmDryRun] = useState(false);
  const [confirmDeleteRecipe, setConfirmDeleteRecipe] = useState(false);
  const [validationNotice, setValidationNotice] = useState("");
  const [frozenRecipeId, setFrozenRecipeId] = useState("");
  const [dryRunJob, setDryRunJob] = useState<{
    job_id: string;
    workspace_id: string;
  } | null>(null);
  const [errors, setErrors] = useState<Issue[]>([]);
  const [error, setError] = useState("");
  const intent = useRef<{ body: string; key: string }>(null);
  const recipesQuery = useRecipes(projectId, true);
  const capabilities = recipesQuery.data?.capabilities ?? null;
  const frozenRecipes = recipesQuery.data?.recipes ?? [];
  const frozenSnapshotIds = new Set(
    frozenRecipes
      .map((item) => item.document.workspace.snapshot_id)
      .filter((id): id is string => Boolean(id)),
  );
  const matchingFrozenRecipe =
    source === "snapshot" && recipe.workspace.snapshot_id
      ? frozenRecipes.find(
          (item) =>
            item.document.workspace.snapshot_id ===
            recipe.workspace.snapshot_id,
        )
      : undefined;
  const displayedFrozenRecipeId =
    frozenRecipeId || matchingFrozenRecipe?.id || "";
  const displayedFrozenRecipe = frozenRecipes.find(
    (item) => item.id === displayedFrozenRecipeId,
  );
  const isSnapshotFrozen = Boolean(displayedFrozenRecipeId);
  const preparedRecipe = (doc: RecipeDocument): RecipeDocument => ({
    ...doc,
    algorithm: doc.algorithm.trim() || "custom",
  });
  const trainingSources = useBuildTrainingSources();
  const selectedSnapshotJob = trainingSources.data?.training_jobs.find(
    (job) => job.id === recipe.workspace.snapshot_id,
  );
  const snapshotInput = useQuery({
    ...trainingInputOptions(recipe.workspace.snapshot_id ?? ""),
    enabled:
      source === "snapshot" && Boolean(recipe.workspace.snapshot_id),
  });
  const datasetId =
    base?.document.bindings.dataset_id ?? selectedDatasetId ?? "";

  async function validateCurrent() {
    if (validating || (source === "snapshot" && !recipe.workspace.snapshot_id))
      return;
    setValidating(true);
    setError("");
    setErrors([]);
    setValidationNotice("");
    try {
      const result = await automationApi.validateRecipe(
        projectId,
        source === "snapshot" ? preparedRecipe(recipe) : undefined,
        datasetId,
      );
      if (result.valid) {
        setValidationNotice(t("p4.recipeValid"));
      } else {
        setErrors(result.errors);
        setError(result.errors[0]?.message ?? t("self.error"));
      }
    } catch (failure) {
      setErrors(requestIssues(failure));
      setError(getApiErrorMessage(failure, t("self.error")));
    } finally {
      setValidating(false);
    }
  }

  async function runDryRun() {
    if (
      dryRunning ||
      !datasetId ||
      (source === "snapshot" && !recipe.workspace.snapshot_id)
    )
      return;
    setDryRunning(true);
    setError("");
    setErrors([]);
    setDryRunJob(null);
    try {
      const result = await automationApi.dryRunRecipe(
        projectId,
        datasetId,
        source === "snapshot" ? preparedRecipe(recipe) : undefined,
      );
      setDryRunJob({
        job_id: result.job_id,
        workspace_id: result.workspace_id,
      });
    } catch (failure) {
      setErrors(requestIssues(failure));
      setError(getApiErrorMessage(failure, t("self.error")));
    } finally {
      setDryRunning(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (source === "snapshot" && !recipe.workspace.snapshot_id))
      return;
    setBusy(true);
    setError("");
    setErrors([]);
    setValidationNotice("");
    setFrozenRecipeId("");
    try {
      const frozen = await automationApi.freeze(
        projectId,
        source === "snapshot" ? preparedRecipe(recipe) : undefined,
      );
      await client.invalidateQueries({
        queryKey: ctQueryKeys.recipes(projectId),
      });
      if (!base || !gate) {
        setFrozenRecipeId(frozen.id);
        return;
      }
      const document = {
        ...base.document,
        gate,
        bindings: { ...base.document.bindings, recipe_id: frozen.id },
        cutover: { mode: cutover },
      };
      const body = JSON.stringify(document);
      if (intent.current?.body !== body)
        intent.current = { body, key: crypto.randomUUID() };
      await ctWorkspaceApi.draft(
        projectId,
        document,
        base.id,
        intent.current.key,
      );
      await client.invalidateQueries({
        queryKey: ctQueryKeys.revisions(projectId),
      });
      setFrozenRecipeId(frozen.id);
    } catch (failure) {
      setErrors(requestIssues(failure));
      setError(getApiErrorMessage(failure, t("self.error")));
    } finally {
      setBusy(false);
    }
  }

  async function removeFrozenRecipe() {
    if (deletingRecipe || !displayedFrozenRecipeId) return;
    setDeletingRecipe(true);
    setError("");
    setErrors([]);
    try {
      await automationApi.deleteRecipe(projectId, displayedFrozenRecipeId);
      await Promise.all([
        client.invalidateQueries({
          queryKey: ctQueryKeys.recipes(projectId),
        }),
        client.invalidateQueries({
          queryKey: ctQueryKeys.revisions(projectId),
        }),
      ]);
      setFrozenRecipeId("");
      setValidationNotice("");
      setConfirmDeleteRecipe(false);
    } catch (failure) {
      setErrors(requestIssues(failure));
      setError(getApiErrorMessage(failure, t("self.error")));
      setConfirmDeleteRecipe(false);
    } finally {
      setDeletingRecipe(false);
    }
  }

  return (
    <Card padding="md">
      <form
        className="flex flex-col gap-page"
        onSubmit={(event) => void save(event)}
      >
        <fieldset className="flex flex-col min-w-0 gap-page" disabled={busy}>
          <div className="grid items-end gap-4 sm:grid-cols-2">
            <Select
              size="lg"
              label={t("p4.source")}
              value={source}
              disabled={busy}
              onChange={(value) => {
                setSource(value);
                setErrors([]);
                setError("");
              }}
              options={[
                { value: "snapshot", label: t("p4.snapshot") },
                { value: "builtin", label: t("p4.hgb") },
              ]}
            />
            {base ? (
              <Select
                size="lg"
                label={t("p4.deploymentMode")}
                value={cutover}
                disabled={busy}
                onChange={(value) => setCutover(value as typeof cutover)}
                options={(base.document.mode === "live" && canAutoCutover
                  ? ["stop_at_candidate", "manual_approval", "automatic"]
                  : ["stop_at_candidate", "manual_approval"]
                ).map((value) => ({
                  value,
                  label: t(`self.options.${value}`),
                }))}
              />
            ) : (
              <Select
                size="lg"
                label={t("self.params.bindings_dataset_id.name")}
                value={selectedDatasetId}
                disabled={busy}
                onChange={setSelectedDatasetId}
                options={readySnapshots.map((item) => ({
                  value: item.id,
                  label: formatResourceLabel(
                    item.display_name ?? item.title,
                    item.id,
                  ),
                }))}
              />
            )}
          </div>
          {source === "snapshot" ? (
            <>
              <Snapshots
                projectId={projectId}
                value={recipe.workspace.snapshot_id ?? ""}
                frozenSnapshotIds={frozenSnapshotIds}
                disabled={busy}
                choose={(id, entrypoint, flavor) => {
                  setFrozenRecipeId("");
                  setValidationNotice("");
                  setError("");
                  setErrors([]);
                  const existing = frozenRecipes.find(
                    (item) => item.document.workspace.snapshot_id === id,
                  );
                  if (existing) {
                    setRecipe(existing.document);
                    return;
                  }
                  const nextFlavor: RecipeDocument["flavor"] =
                    flavor === "pytorch" ? "pytorch" : "sklearn";
                  setRecipe({
                    ...recipe,
                    title: "",
                    algorithm: "",
                    flavor: nextFlavor,
                    outputs: {
                      ...recipe.outputs,
                      model:
                        nextFlavor === "pytorch" ? "model.pt" : "model.joblib",
                      ...(nextFlavor === "pytorch" &&
                      !recipe.outputs.transformer
                        ? { transformer: "preprocessor.skops" }
                        : {}),
                    },
                    calibration:
                      nextFlavor === "pytorch"
                        ? { method: "temperature", score_source: "raw_logit" }
                        : {
                            method: "platt",
                            score_source:
                              recipe.calibration.score_source ===
                              "predict_proba_logit"
                                ? "predict_proba_logit"
                                : "decision_function",
                          },
                    workspace: {
                      ...recipe.workspace,
                      snapshot_id: id,
                      entrypoint,
                    },
                  });
                }}
              />
              {recipe.workspace.snapshot_id && (
                <fieldset
                  disabled={busy || isSnapshotFrozen}
                  className="min-w-0"
                >
                  <RecipeFields
                    recipe={recipe}
                    capabilities={capabilities}
                    errors={errors}
                    snapshotInputEntries={snapshotInput.data?.entries}
                    snapshotOutputs={selectedSnapshotJob?.outputs}
                    changeRecipe={setRecipe}
                  />
                </fieldset>
              )}
            </>
          ) : (
            <Callout variant="info" description={t("p4.builtInHint")} />
          )}
          {base && gate && (
            <GateFields gate={gate} changeGate={setGate} disabled={busy} />
          )}
        </fieldset>
        {error && (
          <Callout
            role="alert"
            variant="danger"
            title={error}
            description={errors.map(({ path, message }, index) => (
              <span className="block wrap-anywhere" key={index}>
                {path} · {message}
              </span>
            ))}
          />
        )}
        {validationNotice && (
          <Callout variant="success" title={validationNotice} />
        )}
        {displayedFrozenRecipeId && (
          <Callout
            variant="success"
            title={
              <span className="flex flex-wrap items-center gap-2">
                <span>{t("p4.recipeFrozen")}</span>
                <EditableResourceName
                  name={
                    displayedFrozenRecipe?.display_name ||
                    defaultDisplayName("recipe", displayedFrozenRecipeId)
                  }
                  isDefaultName={
                    displayedFrozenRecipe?.is_default_name ??
                    !displayedFrozenRecipe?.display_name
                  }
                  onSave={async (nextName) => {
                    await automationApi.renameRecipe(
                      projectId,
                      displayedFrozenRecipeId,
                      nextName,
                    );
                    await client.invalidateQueries({
                      queryKey: ctQueryKeys.recipes(projectId),
                    });
                    toast.success(t("fields.recipeNameUpdated"));
                  }}
                />
                <ResourceId value={displayedFrozenRecipeId} />
              </span>
            }
            description={t("p4.recipeFrozenDescription")}
          />
        )}
        {dryRunJob && (
          <Callout
            variant="info"
            title={
              <span className="flex flex-wrap items-center gap-2">
                <span>{t("p4.dryRunStarted")}</span>
                <ResourceId value={dryRunJob.job_id} />
              </span>
            }
            description={t("p4.dryRunStartedDescription")}
            action={
              <Button asChild size="md" variant="primary">
                <Link
                  to={routes.trainingJob(
                    dryRunJob.workspace_id,
                    dryRunJob.job_id,
                  )}
                >
                  {t("p4.openDryRun")}
                </Link>
              </Button>
            }
          />
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {isSnapshotFrozen ? (
            <Button
              type="button"
              variant="danger"
              loading={deletingRecipe}
              disabled={busy}
              onClick={() => setConfirmDeleteRecipe(true)}
            >
              {t("p4.deleteFrozenRecipe")}
            </Button>
          ) : (
            <>
              <Button
                type="button"
                variant="secondary"
                loading={validating}
                disabled={
                  busy ||
                  (source === "snapshot" && !recipe.workspace.snapshot_id)
                }
                onClick={() => void validateCurrent()}
              >
                {t("p4.validateRecipe")}
              </Button>
              {datasetId && (
                <Button
                  type="button"
                  variant="secondary"
                  loading={dryRunning}
                  disabled={
                    busy ||
                    (source === "snapshot" && !recipe.workspace.snapshot_id)
                  }
                  onClick={() => setConfirmDryRun(true)}
                >
                  {t("p4.dryRun")}
                </Button>
              )}
              <Button
                type="submit"
                loading={busy}
                disabled={
                  source === "snapshot" && !recipe.workspace.snapshot_id
                }
              >
                {base ? t("p4.saveDraft") : t("p4.freezeRecipe")}
              </Button>
            </>
          )}
        </div>
      </form>
      <ConfirmDialog
        open={confirmDryRun}
        title={t("ui.confirmDryRunTitle")}
        description={t("ui.confirmDryRunDescription", {
          flavor: source === "snapshot" ? recipe.flavor : "sklearn",
          profile:
            source === "snapshot" ? recipe.resources.cpu_profile : "small",
        })}
        confirmText={t("p4.dryRun")}
        loading={dryRunning}
        onCancel={() => {
          if (!dryRunning) setConfirmDryRun(false);
        }}
        onConfirm={() => {
          if (dryRunning) return;
          void (async () => {
            await runDryRun();
            setConfirmDryRun(false);
          })();
        }}
      />
      <ConfirmDialog
        open={confirmDeleteRecipe}
        tone="danger"
        title={t("p4.confirmDeleteRecipeTitle")}
        description={t("p4.confirmDeleteRecipeDescription")}
        loading={deletingRecipe}
        onCancel={() => {
          if (!deletingRecipe) setConfirmDeleteRecipe(false);
        }}
        onConfirm={() => {
          void removeFrozenRecipe();
        }}
      />
    </Card>
  );
}

function Snapshots({
  projectId,
  value,
  frozenSnapshotIds,
  choose,
  disabled,
}: {
  projectId: string;
  value: string;
  frozenSnapshotIds: Set<string>;
  choose: (id: string, entrypoint: string, flavor: string) => void;
  disabled: boolean;
}) {
  const { t, date } = useCtFormatters();
  const jobs = useBuildTrainingSources();
  return (
    <CtContent query={jobs}>
      {({ training_jobs }) => {
        const options = training_jobs.filter(
          (job) =>
            job.status === "completed" &&
            (job.model_flavor === "sklearn" ||
              job.model_flavor === "pytorch") &&
            (!job.project_id || job.project_id === projectId) &&
            Boolean(job.code_snapshot_uri),
        );
        return options.length ? (
          <Select
            size="lg"
            label={t("p4.snapshot")}
            value={value}
            placeholder={t("self.choose")}
            disabled={disabled}
            options={options.map((job) => ({
              value: job.id,
              label: `${job.project_name ? `${job.project_name} · ` : ""}${formatResourceLabel(job.display_name ?? "", job.id)} (${job.model_flavor}) · ${date(job.completed_at)}`,
              badge: frozenSnapshotIds.has(job.id) ? (
                <Badge variant="success" className="shrink-0">
                  {t("p4.recipeFrozenBadge")}
                </Badge>
              ) : undefined,
            }))}
            onChange={(id) => {
              const job = options.find((row) => row.id === id);
              if (job) choose(job.id, job.entry_point, job.model_flavor);
            }}
          />
        ) : (
          <Callout
            variant="warning"
            title={t("p4.noSnapshots")}
            action={
              <Button asChild variant="primary" size="md">
                <Link to={routes.training}>{t("p4.openTrainingWorkspace")}</Link>
              </Button>
            }
          />
        );
      }}
    </CtContent>
  );
}

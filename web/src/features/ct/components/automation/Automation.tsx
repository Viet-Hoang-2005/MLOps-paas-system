import { useEffect, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Plus } from "lucide-react";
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
import { CollapsibleSection } from "@/shared/components/ui/CollapsibleSection";
import { Select } from "@/shared/components/ui/Select";
import { requestIssues } from "@/features/ct/api/ctWorkspaceApi";
import { automationApi } from "@/features/ct/api/automationApi";
import { RecipeFields } from "./RecipeFields";
import type {
  DatasetView,
  Issue,
  RecipeDocument,
} from "@/features/ct/workspaceTypes";

const DRAFT_RECIPE_VALUE = "__draft__";

interface Step3Selection {
  snapshot: { id: string; entrypoint: string; flavor: string } | null;
  recipeId: string;
}

function step3StorageKey(projectId: string) {
  return `ct:step3-selection:${projectId}`;
}

function readStep3Selection(projectId: string): Step3Selection {
  try {
    const raw = sessionStorage.getItem(step3StorageKey(projectId));
    if (!raw) return { snapshot: null, recipeId: DRAFT_RECIPE_VALUE };
    const parsed = JSON.parse(raw) as Partial<Step3Selection>;
    const snap = parsed.snapshot;
    const validSnap =
      snap &&
      typeof snap.id === "string" &&
      typeof snap.entrypoint === "string" &&
      typeof snap.flavor === "string"
        ? { id: snap.id, entrypoint: snap.entrypoint, flavor: snap.flavor }
        : null;
    const recipeId =
      typeof parsed.recipeId === "string"
        ? parsed.recipeId
        : DRAFT_RECIPE_VALUE;
    return { snapshot: validSnap, recipeId };
  } catch {
    return { snapshot: null, recipeId: DRAFT_RECIPE_VALUE };
  }
}

function writeStep3Selection(projectId: string, selection: Step3Selection) {
  try {
    sessionStorage.setItem(
      step3StorageKey(projectId),
      JSON.stringify(selection),
    );
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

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

function createDefaultRecipeForSnapshot(
  snapshotId: string,
  entrypoint: string,
  flavor: string,
): RecipeDocument {
  const nextFlavor: RecipeDocument["flavor"] =
    flavor === "pytorch" ? "pytorch" : "sklearn";
  return {
    ...snapshotRecipe,
    flavor: nextFlavor,
    outputs: {
      ...snapshotRecipe.outputs,
      model: nextFlavor === "pytorch" ? "model.pt" : "model.joblib",
      ...(nextFlavor === "pytorch"
        ? { transformer: "preprocessor.skops" }
        : {}),
    },
    calibration:
      nextFlavor === "pytorch"
        ? { method: "temperature", score_source: "raw_logit" }
        : { method: "platt", score_source: "decision_function" },
    workspace: {
      ...snapshotRecipe.workspace,
      snapshot_id: snapshotId,
      entrypoint,
    },
  };
}

export function Automation({
  projectId,
  snapshots,
  onReadyChange,
}: {
  projectId: string;
  snapshots: DatasetView[];
  onReadyChange?: (ready: boolean) => void;
}) {
  const { t } = useCtFormatters();
  const readySnapshots = snapshots.filter((item) => item.state === "ready");
  useEffect(() => {
    if (readySnapshots.length === 0) onReadyChange?.(false);
  }, [readySnapshots.length, onReadyChange]);
  return (
    <Stack as="section" gap="group" className="min-w-0">
      <Title title={t("p4.automation")} description={t("p4.intro")} />
      {readySnapshots.length > 0 ? (
        <AutomationDraft
          projectId={projectId}
          readySnapshots={readySnapshots}
          onReadyChange={onReadyChange}
        />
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
  readySnapshots,
  onReadyChange,
}: {
  projectId: string;
  readySnapshots: DatasetView[];
  onReadyChange?: (ready: boolean) => void;
}) {
  const { t } = useCtFormatters();
  const client = useQueryClient();
  const [selectedDatasetId, setSelectedDatasetId] = useState(
    readySnapshots[0]?.id ?? "",
  );
  const [initialSelection] = useState<Step3Selection>(() =>
    readStep3Selection(projectId),
  );
  const [selectedSnapshot, setSelectedSnapshot] = useState<{
    id: string;
    entrypoint: string;
    flavor: string;
  } | null>(initialSelection.snapshot);
  const [selectedRecipeId, setSelectedRecipeId] = useState<string>(
    initialSelection.recipeId,
  );
  const [hasExplicitDraft, setHasExplicitDraft] = useState(
    Boolean(
      initialSelection.snapshot &&
        initialSelection.recipeId === DRAFT_RECIPE_VALUE,
    ),
  );
  const [draftRecipe, setDraftRecipe] = useState<RecipeDocument>(() =>
    initialSelection.snapshot
      ? createDefaultRecipeForSnapshot(
          initialSelection.snapshot.id,
          initialSelection.snapshot.entrypoint,
          initialSelection.snapshot.flavor,
        )
      : { ...snapshotRecipe },
  );
  const [busy, setBusy] = useState(false);
  const [validating, setValidating] = useState(false);
  const [dryRunning, setDryRunning] = useState(false);
  const [deletingRecipe, setDeletingRecipe] = useState(false);
  const [confirmDryRun, setConfirmDryRun] = useState(false);
  const [confirmDeleteRecipe, setConfirmDeleteRecipe] = useState(false);
  const [validationNotice, setValidationNotice] = useState("");
  const [dryRunJob, setDryRunJob] = useState<{
    job_id: string;
    workspace_id: string;
  } | null>(null);
  const [errors, setErrors] = useState<Issue[]>([]);
  const [error, setError] = useState("");

  const recipesQuery = useRecipes(projectId, true);
  const capabilities = recipesQuery.data?.capabilities ?? null;
  const frozenRecipes = recipesQuery.data?.recipes ?? [];

  const snapshotId = selectedSnapshot?.id ?? "";
  const snapshotFrozenRecipes = snapshotId
    ? frozenRecipes.filter(
        (item) => item.document.workspace.snapshot_id === snapshotId,
      )
    : [];

  const showDraftOption =
    Boolean(snapshotId) &&
    (snapshotFrozenRecipes.length === 0 || hasExplicitDraft);

  const matchedFrozenRecipe =
    selectedRecipeId !== DRAFT_RECIPE_VALUE
      ? snapshotFrozenRecipes.find((item) => item.id === selectedRecipeId)
      : undefined;

  const isDraftMode =
    selectedRecipeId === DRAFT_RECIPE_VALUE ||
    (!matchedFrozenRecipe && snapshotFrozenRecipes.length === 0);

  const activeFrozenRecipe = isDraftMode
    ? undefined
    : (matchedFrozenRecipe ?? snapshotFrozenRecipes[0]);

  const hasSelectedFrozenRecipe = Boolean(activeFrozenRecipe);
  useEffect(() => {
    onReadyChange?.(hasSelectedFrozenRecipe);
  }, [hasSelectedFrozenRecipe, onReadyChange]);

  useEffect(() => {
    writeStep3Selection(projectId, {
      snapshot: selectedSnapshot,
      recipeId: activeFrozenRecipe ? activeFrozenRecipe.id : selectedRecipeId,
    });
  }, [projectId, selectedSnapshot, activeFrozenRecipe, selectedRecipeId]);

  const displayedRecipe = activeFrozenRecipe
    ? activeFrozenRecipe.document
    : draftRecipe;

  const effectiveRecipeValue = activeFrozenRecipe
    ? activeFrozenRecipe.id
    : DRAFT_RECIPE_VALUE;

  const preparedRecipe = (doc: RecipeDocument): RecipeDocument => ({
    ...doc,
    algorithm: doc.algorithm.trim() || "custom",
  });

  const trainingSources = useBuildTrainingSources();
  const selectedSnapshotJob = trainingSources.data?.training_jobs.find(
    (job) => job.id === snapshotId,
  );
  const snapshotInput = useQuery({
    ...trainingInputOptions(snapshotId),
    enabled: Boolean(snapshotId),
  });
  const datasetId = selectedDatasetId;

  function chooseSnapshot(id: string, entrypoint: string, flavor: string) {
    setSelectedSnapshot({ id, entrypoint, flavor });
    setValidationNotice("");
    setDryRunJob(null);
    setError("");
    setErrors([]);
    const existingForSnapshot = frozenRecipes.filter(
      (item) => item.document.workspace.snapshot_id === id,
    );
    setDraftRecipe(createDefaultRecipeForSnapshot(id, entrypoint, flavor));
    if (existingForSnapshot.length > 0) {
      setHasExplicitDraft(false);
      setSelectedRecipeId(existingForSnapshot[0].id);
    } else {
      setHasExplicitDraft(true);
      setSelectedRecipeId(DRAFT_RECIPE_VALUE);
    }
  }

  function startNewDraft() {
    if (!selectedSnapshot) return;
    setValidationNotice("");
    setDryRunJob(null);
    setError("");
    setErrors([]);
    setDraftRecipe(
      createDefaultRecipeForSnapshot(
        selectedSnapshot.id,
        selectedSnapshot.entrypoint,
        selectedSnapshot.flavor,
      ),
    );
    setHasExplicitDraft(true);
    setSelectedRecipeId(DRAFT_RECIPE_VALUE);
  }

  function discardDraft() {
    if (snapshotFrozenRecipes.length === 0) return;
    setHasExplicitDraft(false);
    setSelectedRecipeId(snapshotFrozenRecipes[0].id);
    setValidationNotice("");
    setError("");
    setErrors([]);
  }

  async function validateCurrent() {
    if (validating || !snapshotId) return;
    setValidating(true);
    setError("");
    setErrors([]);
    setValidationNotice("");
    try {
      const result = await automationApi.validateRecipe(
        projectId,
        preparedRecipe(displayedRecipe),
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
    if (dryRunning || !datasetId || !snapshotId) return;
    setDryRunning(true);
    setError("");
    setErrors([]);
    setDryRunJob(null);
    try {
      const result = await automationApi.dryRunRecipe(
        projectId,
        datasetId,
        preparedRecipe(displayedRecipe),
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
    if (busy || !snapshotId || !isDraftMode) return;
    setBusy(true);
    setError("");
    setErrors([]);
    setValidationNotice("");
    try {
      const frozen = await automationApi.freeze(
        projectId,
        preparedRecipe(draftRecipe),
      );
      await client.invalidateQueries({
        queryKey: ctQueryKeys.recipes(projectId),
      });
      setHasExplicitDraft(false);
      setSelectedRecipeId(frozen.id);
      toast.success(t("p4.recipeFrozen"));
    } catch (failure) {
      setErrors(requestIssues(failure));
      setError(getApiErrorMessage(failure, t("self.error")));
    } finally {
      setBusy(false);
    }
  }

  async function removeFrozenRecipe() {
    if (deletingRecipe || !activeFrozenRecipe) return;
    const removedId = activeFrozenRecipe.id;
    setDeletingRecipe(true);
    setError("");
    setErrors([]);
    try {
      await automationApi.deleteRecipe(projectId, removedId);
      await Promise.all([
        client.invalidateQueries({
          queryKey: ctQueryKeys.recipes(projectId),
        }),
        client.invalidateQueries({
          queryKey: ctQueryKeys.revisions(projectId),
        }),
      ]);
      const remaining = snapshotFrozenRecipes.filter(
        (item) => item.id !== removedId,
      );
      if (remaining.length > 0) {
        setHasExplicitDraft(false);
        setSelectedRecipeId(remaining[0].id);
      } else if (selectedSnapshot) {
        setDraftRecipe(
          createDefaultRecipeForSnapshot(
            selectedSnapshot.id,
            selectedSnapshot.entrypoint,
            selectedSnapshot.flavor,
          ),
        );
        setHasExplicitDraft(true);
        setSelectedRecipeId(DRAFT_RECIPE_VALUE);
      }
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

  const recipeSelectOptions = [
    ...(showDraftOption
      ? [
          {
            value: DRAFT_RECIPE_VALUE,
            label: draftRecipe.title.trim() || t("p4.newRecipeDraft"),
            badge: (
              <Badge variant="info" className="shrink-0">
                {t("self.draft")}
              </Badge>
            ),
          },
        ]
      : []),
    ...snapshotFrozenRecipes.map((item) => ({
      value: item.id,
      label: formatResourceLabel(
        item.display_name ||
          item.document.title ||
          defaultDisplayName("recipe", item.id),
        item.id,
      ),
      badge: (
        <Badge variant="success" className="shrink-0">
          {t("p4.recipeFrozenBadge")}
        </Badge>
      ),
    })),
  ];

  return (
    <Stack gap="section" className="min-w-0">
      <Card as="section" padding="md" gap="group" className="min-w-0">
        <Title
          title={t("p4.sourceCardTitle")}
          description={t("p4.sourceCardDescription")}
        />
        <div className="flex flex-col gap-4">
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
          <Snapshots
            projectId={projectId}
            value={snapshotId}
            disabled={busy}
            choose={chooseSnapshot}
          />
        </div>
      </Card>

      {snapshotId && (
        <>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1">
              <Select
                size="lg"
                label={t("p4.selectRecipe")}
                value={effectiveRecipeValue}
                disabled={busy}
                options={recipeSelectOptions}
                onChange={(nextValue) => {
                  setSelectedRecipeId(nextValue);
                  setValidationNotice("");
                  setError("");
                  setErrors([]);
                }}
              />
            </div>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              className="shrink-0"
              icon={<Plus className="h-4 w-4" />}
              disabled={busy || isDraftMode}
              onClick={startNewDraft}
            >
              {t("p4.newRecipe")}
            </Button>
          </div>

          <Card as="section" padding="md" gap="group" className="min-w-0">
            <Title
              title={
                activeFrozenRecipe ? (
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <EditableResourceName
                      name={
                        activeFrozenRecipe.display_name ||
                        defaultDisplayName("recipe", activeFrozenRecipe.id)
                      }
                      isDefaultName={
                        activeFrozenRecipe.is_default_name ??
                        !activeFrozenRecipe.display_name
                      }
                      textClassName="text-style-section-title text-color-foreground"
                      onSave={async (nextName) => {
                        await automationApi.renameRecipe(
                          projectId,
                          activeFrozenRecipe.id,
                          nextName,
                        );
                        await client.invalidateQueries({
                          queryKey: ctQueryKeys.recipes(projectId),
                        });
                        toast.success(t("fields.recipeNameUpdated"));
                      }}
                    />
                    <ResourceId value={activeFrozenRecipe.id} />
                    <Badge variant="success">{t("p4.recipeFrozenBadge")}</Badge>
                  </span>
                ) : (
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <span>{t("p4.recipeCardTitle")}</span>
                    <Badge variant="info">{t("self.draft")}</Badge>
                  </span>
                )
              }
              description={
                activeFrozenRecipe
                  ? t("p4.recipeFrozenReadOnly")
                  : t("p4.recipeDraftDescription")
              }
            />

            <form
              className="flex flex-col gap-page"
              onSubmit={(event) => void save(event)}
          >
            <CollapsibleSection
              key={`${effectiveRecipeValue}-${isDraftMode ? "draft" : "frozen"}`}
              title={t("p4.recipeDetails")}
              defaultOpen={isDraftMode || errors.length > 0}
              contentClassName="flex flex-col gap-page"
            >
              <fieldset disabled={busy || !isDraftMode} className="min-w-0">
                <RecipeFields
                  recipe={displayedRecipe}
                  capabilities={capabilities}
                  errors={errors}
                  snapshotInputEntries={snapshotInput.data?.entries}
                  snapshotOutputs={selectedSnapshotJob?.outputs}
                  changeRecipe={setDraftRecipe}
                />
              </fieldset>
            </CollapsibleSection>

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
              {isDraftMode && snapshotFrozenRecipes.length > 0 && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  onClick={discardDraft}
                >
                  {t("p4.discardDraft")}
                </Button>
              )}
              <Button
                type="button"
                variant="secondary"
                loading={validating}
                disabled={busy}
                onClick={() => void validateCurrent()}
              >
                {t("p4.validateRecipe")}
              </Button>
              {datasetId && (
                <Button
                  type="button"
                  variant="secondary"
                  loading={dryRunning}
                  disabled={busy}
                  onClick={() => setConfirmDryRun(true)}
                >
                  {t("p4.dryRun")}
                </Button>
              )}
              {isDraftMode ? (
                <Button type="submit" loading={busy}>
                  {t("p4.freezeRecipe")}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="danger"
                  loading={deletingRecipe}
                  disabled={busy}
                  onClick={() => setConfirmDeleteRecipe(true)}
                >
                  {t("p4.deleteFrozenRecipe")}
                </Button>
              )}
            </div>
          </form>
          </Card>
        </>
      )}

      <ConfirmDialog
        open={confirmDryRun}
        title={t("ui.confirmDryRunTitle")}
        description={t("ui.confirmDryRunDescription", {
          flavor: displayedRecipe.flavor,
          profile: displayedRecipe.resources.cpu_profile,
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
    </Stack>
  );
}

function Snapshots({
  projectId,
  value,
  choose,
  disabled,
}: {
  projectId: string;
  value: string;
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
              label: `${formatResourceLabel(job.display_name ?? "", job.id)} (${job.model_flavor}) · ${date(job.completed_at)}`,
            }))}
            onChange={(id) => {
              const job = options.find((row) => row.id === id);
              if (job) choose(job.id, job.entry_point, job.model_flavor);
            }}
            footer={
              <Button
                asChild
                variant="ghost"
                size="md"
                fullWidth
                icon={<Plus className="h-4 w-4" />}
                className="justify-start rounded-compact px-3 hover:scale-100 hover:bg-surface-hover hover:text-color-foreground active:scale-100 active:bg-surface-active"
              >
                <Link to={routes.training}>
                  {t("p4.createTrainingWorkspace")}
                </Link>
              </Button>
            }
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

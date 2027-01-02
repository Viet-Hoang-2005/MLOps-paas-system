import { useTranslation } from "react-i18next";
import { Title } from "@/shared/components/layout/Title";
import { Divider } from "@/shared/components/ui/Divider";
import { Input } from "@/shared/components/ui/Input";
import { Select, type SelectOption } from "@/shared/components/ui/Select";
import { formatDuration } from "@/shared/lib/formatDuration";
import { choices } from "@/features/ct/lib/policy";
import type { TrainingOutput } from "@/features/training/types";
import type { WorkspaceEntry } from "@/features/training/workspaceTypes";
import type {
  Issue,
  PolicyDocument,
  RecipeCapabilities,
  RecipeDocument,
} from "@/features/ct/workspaceTypes";

const workspaceFiles = [
  "entrypoint",
  "config_file",
  "requirements_file",
  "feature_schema_file",
] as const;

const requiredOutputRoles = [
  "model",
  "input_schema",
  "label_mapping",
  "calibration",
  "metrics",
] as const;

const gateNumbers = [
  "min_rows",
  "min_positives",
  "minimum_primary_improvement",
  "historical_max_primary_loss",
  "historical_max_recall_loss",
  "historical_max_brier_increase",
] as const;

const group = "grid min-w-0 gap-4 sm:grid-cols-2";
const fileNamePattern = "(?!.*[.][.])[A-Za-z0-9_][A-Za-z0-9_.\\-]{0,63}";
const configKeyPattern = "(?!.*[.][.])[A-Za-z0-9_][A-Za-z0-9_.\\-]{0,127}";
const defaultRuntimeOptions = [300, 600, 900, 1800, 3600];

const basename = (path: string) => path.split("/").pop() ?? path;

function workspaceFileOptions(
  entries: WorkspaceEntry[] | undefined,
  key: (typeof workspaceFiles)[number],
  currentValue: string,
): SelectOption[] {
  if (!entries?.length) return [];
  const files = entries.filter((entry) => entry.kind !== "folder");
  const suffix =
    key === "entrypoint"
      ? ".py"
      : key === "requirements_file"
        ? ".txt"
        : ".json";
  const matched = files.filter((entry) =>
    entry.path.toLowerCase().endsWith(suffix),
  );
  const source = matched.length > 0 ? matched : files;
  const options: SelectOption[] = source.map((entry) => ({
    value: entry.path,
    label: entry.path,
  }));
  if (currentValue && !options.some((opt) => opt.value === currentValue)) {
    options.unshift({ value: currentValue, label: currentValue });
  }
  return options;
}

function outputFileOptions(
  outputs: TrainingOutput[] | undefined,
  role: (typeof requiredOutputRoles)[number] | "transformer",
  currentValue: string,
): SelectOption[] {
  if (!outputs?.length) return [];
  const matched = outputs.filter((asset) => {
    const groupName = asset.metadata?.group;
    const lower = asset.relative_path.toLowerCase();
    if (role === "model") return groupName === "model";
    if (role === "transformer") {
      return groupName === "metadata" && lower.endsWith(".skops");
    }
    return groupName === "metadata" && lower.endsWith(".json");
  });
  const seen = new Set<string>();
  const options: SelectOption[] = [];
  for (const asset of matched) {
    const name = basename(asset.relative_path);
    if (seen.has(name)) continue;
    seen.add(name);
    options.push({ value: name, label: asset.relative_path });
  }
  if (
    options.length > 0 &&
    currentValue &&
    !options.some((opt) => opt.value === currentValue)
  ) {
    options.unshift({ value: currentValue, label: currentValue });
  }
  return options;
}

export function RecipeFields({
  recipe,
  capabilities,
  errors,
  snapshotInputEntries,
  snapshotOutputs,
  changeRecipe,
}: {
  recipe: RecipeDocument;
  capabilities?: RecipeCapabilities | null;
  errors: Issue[];
  snapshotInputEntries?: WorkspaceEntry[];
  snapshotOutputs?: TrainingOutput[];
  changeRecipe: (recipe: RecipeDocument) => void;
}) {
  const { t } = useTranslation("ct");
  const fieldError = (path: string) =>
    errors.find(
      (issue) => issue.path === path || issue.path === `/document${path}`,
    )?.message;
  const runtimeChoices = capabilities?.runtime_options?.length
    ? capabilities.runtime_options
    : defaultRuntimeOptions;
  const runtimeError = fieldError("/resources/max_runtime_seconds");
  const cpuProfiles = capabilities?.cpu_profiles ?? [
    "small",
    "medium",
    "large",
  ];
  const cpuProfileDetailMap = new Map(
    (capabilities?.cpu_profile_details ?? []).map((item) => [item.id, item]),
  );
  const localGpuDevices = capabilities?.local_gpu?.devices ?? [];
  const isLocalBackend =
    capabilities?.backend === "docker" || Boolean(capabilities?.local_gpu);
  const primaryLocalGpu = localGpuDevices[0];
  const localGpuLabel = primaryLocalGpu
    ? primaryLocalGpu.memory_total_mib
      ? `${primaryLocalGpu.name} (${primaryLocalGpu.memory_total_mib} MiB)`
      : primaryLocalGpu.name
    : null;
  const gpuOptionLabel = isLocalBackend
    ? (localGpuLabel ?? t("p4.localGpuUnavailable"))
    : t("p4.accelerators.gpu");
  const gpuOptionDisabled = isLocalBackend && !primaryLocalGpu;
  const scoreSources: RecipeDocument["calibration"]["score_source"][] =
    recipe.flavor === "pytorch"
      ? ["raw_logit"]
      : ["decision_function", "predict_proba_logit"];
  const accelType = recipe.resources.accelerator_type ?? "none";

  return (
    <div className="flex flex-col gap-page">
      <div className={group}>
        <Title
          className="col-span-full"
          title={t("p4.setup")}
          description={t("p4.setupDescription")}
        />
        <Input
          size="lg"
          maxLength={80}
          label={`${t("p4.recipeTitle")} (${t("setup.optional")})`}
          placeholder={t("p4.titlePlaceholder")}
          value={recipe.title}
          error={fieldError("/title")}
          onChange={(event) =>
            changeRecipe({ ...recipe, title: event.target.value })
          }
        />
        <Input
          size="lg"
          maxLength={64}
          pattern="[A-Za-z][A-Za-z0-9_]{0,63}"
          label={`${t("p4.algorithm")} (${t("setup.optional")})`}
          placeholder={t("p4.algorithmPlaceholder")}
          value={recipe.algorithm}
          error={fieldError("/algorithm")}
          onChange={(event) =>
            changeRecipe({ ...recipe, algorithm: event.target.value })
          }
        />
        <Select
          size="lg"
          label={t("p4.flavor")}
          value={recipe.flavor}
          options={(
            capabilities?.supported_flavors ?? ["sklearn", "pytorch"]
          ).map((flavor) => ({ value: flavor, label: flavor }))}
          onChange={(value) => {
            const flavor = value as RecipeDocument["flavor"];
            const nextOutputs = {
              ...recipe.outputs,
              model: flavor === "pytorch" ? "model.pt" : "model.joblib",
              ...(flavor === "pytorch" && !recipe.outputs.transformer
                ? { transformer: "preprocessor.skops" }
                : {}),
            };
            changeRecipe({
              ...recipe,
              flavor,
              outputs: nextOutputs,
              calibration:
                flavor === "pytorch"
                  ? { method: "temperature", score_source: "raw_logit" }
                  : { method: "platt", score_source: "decision_function" },
              resources: {
                ...recipe.resources,
                ...(flavor !== "pytorch"
                  ? { accelerator_type: "none", accelerator_model: "" }
                  : {}),
              },
            });
          }}
        />
        <Select
          size="lg"
          label={t("p4.scoreSource")}
          value={recipe.calibration.score_source}
          options={scoreSources.map((source) => ({
            value: source,
            label: t(`p4.scoreSources.${source}`),
          }))}
          onChange={(value) =>
            changeRecipe({
              ...recipe,
              calibration: {
                ...recipe.calibration,
                score_source:
                  value as RecipeDocument["calibration"]["score_source"],
              },
            })
          }
        />
      </div>

      <Divider />
      <div className={group}>
        <Title
          className="col-span-full"
          title={t("p4.resources")}
          description={t("p4.resourcesDescription")}
        />
        <Select
          size="lg"
          label={t("p4.profile")}
          value={recipe.resources.cpu_profile}
          options={cpuProfiles.map((profile) => {
            const detail = cpuProfileDetailMap.get(profile);
            return {
              value: profile,
              label: detail
                ? `${t(`p4.profileNames.${profile}`)} · ${detail.vcpu} vCPU / ${detail.memory_mb} MiB`
                : t(`p4.profiles.${profile}`),
            };
          })}
          onChange={(value) =>
            changeRecipe({
              ...recipe,
              resources: {
                ...recipe.resources,
                cpu_profile:
                  value as RecipeDocument["resources"]["cpu_profile"],
              },
            })
          }
        />
        <div>
          <Select
            size="lg"
            label={t("p4.runtime")}
            value={String(recipe.resources.max_runtime_seconds)}
            options={runtimeChoices.map((seconds) => ({
              value: String(seconds),
              label: `${formatDuration(seconds)} (${seconds}s)`,
            }))}
            onChange={(value) =>
              changeRecipe({
                ...recipe,
                resources: {
                  ...recipe.resources,
                  max_runtime_seconds: Number(value),
                },
              })
            }
          />
          {runtimeError && (
            <p className="mt-1 text-style-caption text-color-danger">
              {runtimeError}
            </p>
          )}
        </div>
        {capabilities?.gpu_enabled && recipe.flavor === "pytorch" && (
          <>
            <Select
              size="lg"
              label={t("p4.accelerator")}
              value={accelType}
              options={[
                { value: "none", label: t("p4.accelerators.none") },
                {
                  value: "gpu",
                  label: gpuOptionLabel,
                  disabled: gpuOptionDisabled,
                },
              ]}
              onChange={(value) =>
                changeRecipe({
                  ...recipe,
                  resources: {
                    ...recipe.resources,
                    accelerator_type: value as "none" | "gpu",
                    accelerator_model:
                      value === "gpu"
                        ? (capabilities.gpu_models[0] ?? "")
                        : "",
                  },
                })
              }
            />
            {accelType === "gpu" && capabilities.gpu_models.length > 0 && (
              <Select
                size="lg"
                label={t("p4.gpuModel")}
                value={recipe.resources.accelerator_model ?? ""}
                options={capabilities.gpu_models.map((gpu) => ({
                  value: gpu,
                  label:
                    gpu === "t4"
                      ? "NVIDIA T4 (16 GB)"
                      : gpu === "a10g"
                        ? "NVIDIA A10G (24 GB)"
                        : gpu.toUpperCase(),
                }))}
                onChange={(value) =>
                  changeRecipe({
                    ...recipe,
                    resources: {
                      ...recipe.resources,
                      accelerator_model: value as "" | "t4" | "a10g",
                    },
                  })
                }
              />
            )}
          </>
        )}
      </div>

      <Divider />
      <div className={group}>
        <Title
          className="col-span-full"
          title={t("ui.advancedFiles")}
          description={t("p4.workspaceFilesDescription")}
        />
        {workspaceFiles.map((key) => {
            const options = workspaceFileOptions(
              snapshotInputEntries,
              key,
              recipe.workspace[key],
            );
            const error = fieldError(`/workspace/${key}`);
            if (options.length > 0) {
              return (
                <div key={key}>
                  <Select
                    size="lg"
                    label={t(`p4.workspace.${key}`)}
                    value={recipe.workspace[key]}
                    options={options}
                    onChange={(value) =>
                      changeRecipe({
                        ...recipe,
                        workspace: { ...recipe.workspace, [key]: value },
                      })
                    }
                  />
                  {error && (
                    <p className="mt-1 text-style-caption text-color-danger">
                      {error}
                    </p>
                  )}
                </div>
              );
            }
            return (
              <Input
                key={key}
                required
                size="lg"
                pattern={fileNamePattern}
                label={t(`p4.workspace.${key}`)}
                value={recipe.workspace[key]}
                error={error}
                onChange={(event) =>
                  changeRecipe({
                    ...recipe,
                    workspace: { ...recipe.workspace, [key]: event.target.value },
                  })
                }
              />
            );
          })}
        </div>
        <Divider />
        <div className={group}>
          <Title
            className="col-span-full"
            title={t("p4.inputs")}
            description={t("p4.inputsDescription")}
          />
          {recipe.inputs.map((input, index) => (
            <div key={input.role} className="contents">
              {(["file_name", "config_key"] as const).map((key) => (
                <Input
                  key={key}
                  required
                  size="lg"
                  pattern={
                    key === "file_name" ? fileNamePattern : configKeyPattern
                  }
                  label={t(key === "file_name" ? "p4.file" : "p4.configKey", {
                    role: t(`p4.roles.${input.role}`),
                  })}
                  value={input[key]}
                  error={
                    fieldError(`/inputs/${index}/${key}`) ??
                    fieldError(`/inputs/${key}`)
                  }
                  onChange={(event) =>
                    changeRecipe({
                      ...recipe,
                      inputs: recipe.inputs.map((row) =>
                        row.role === input.role
                          ? { ...row, [key]: event.target.value }
                          : row,
                      ),
                    })
                  }
                />
              ))}
            </div>
          ))}
        </div>
        <Divider />
        <div className={group}>
          <Title
            className="col-span-full"
            title={t("p4.outputs")}
            description={t("p4.outputsDescription")}
          />
          {requiredOutputRoles.map((role) => {
            const options = outputFileOptions(
              snapshotOutputs,
              role,
              recipe.outputs[role],
            );
            const error = fieldError(`/outputs/${role}`);
            if (options.length > 0) {
              return (
                <div key={role}>
                  <Select
                    size="lg"
                    label={t(`p4.roles.${role}`)}
                    value={recipe.outputs[role]}
                    options={options}
                    onChange={(value) =>
                      changeRecipe({
                        ...recipe,
                        outputs: { ...recipe.outputs, [role]: value },
                      })
                    }
                  />
                  {error && (
                    <p className="mt-1 text-style-caption text-color-danger">
                      {error}
                    </p>
                  )}
                </div>
              );
            }
            return (
              <Input
                key={role}
                required
                size="lg"
                pattern={fileNamePattern}
                label={t(`p4.roles.${role}`)}
                value={recipe.outputs[role]}
                error={error}
                onChange={(event) =>
                  changeRecipe({
                    ...recipe,
                    outputs: { ...recipe.outputs, [role]: event.target.value },
                  })
                }
              />
            );
          })}
          {(() => {
            const transformerOptions = outputFileOptions(
              snapshotOutputs,
              "transformer",
              recipe.outputs.transformer ?? "",
            );
            const transformerError = fieldError("/outputs/transformer");
            const transformerLabel =
              recipe.flavor === "pytorch"
                ? t("p4.roles.transformer")
                : `${t("p4.roles.transformer")} (${t("setup.optional")})`;
            if (transformerOptions.length > 0) {
              const selectOptions =
                recipe.flavor === "pytorch"
                  ? transformerOptions
                  : [
                      { value: "", label: t("p4.noTransformer") },
                      ...transformerOptions,
                    ];
              return (
                <div>
                  <Select
                    size="lg"
                    label={transformerLabel}
                    value={recipe.outputs.transformer ?? ""}
                    options={selectOptions}
                    onChange={(value) => {
                      const nextOutputs = { ...recipe.outputs };
                      if (value.trim()) nextOutputs.transformer = value;
                      else delete nextOutputs.transformer;
                      changeRecipe({ ...recipe, outputs: nextOutputs });
                    }}
                  />
                  {transformerError && (
                    <p className="mt-1 text-style-caption text-color-danger">
                      {transformerError}
                    </p>
                  )}
                </div>
              );
            }
            return (
              <Input
                size="lg"
                required={recipe.flavor === "pytorch"}
                pattern={fileNamePattern}
                placeholder={t("p4.transformerPlaceholder")}
                label={transformerLabel}
                value={recipe.outputs.transformer ?? ""}
                error={transformerError}
                onChange={(event) => {
                  const value = event.target.value;
                  const nextOutputs = { ...recipe.outputs };
                  if (value.trim()) nextOutputs.transformer = value;
                  else delete nextOutputs.transformer;
                  changeRecipe({ ...recipe, outputs: nextOutputs });
                }}
              />
            );
          })()}
        </div>
    </div>
  );
}

export function GateFields({
  gate,
  changeGate,
  disabled,
}: {
  gate: PolicyDocument["gate"];
  changeGate: (gate: PolicyDocument["gate"]) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation("ct");
  return (
    <div className="flex flex-col gap-section">
      <Divider />
      <div className={group}>
        <Title
          className="col-span-full"
          title={t("runs.gate")}
          description={t("p4.gateDescription")}
        />
        <Select
          size="lg"
          label={t("self.params.gate_metric.name")}
          disabled={disabled}
          value={gate.metric}
          options={choices["gate.metric"].map((value) => ({
            value,
            label: t(`self.options.${value}`),
          }))}
          onChange={(value) =>
            changeGate({ ...gate, metric: value as typeof gate.metric })
          }
        />
        {gateNumbers.map((key) => (
          <Input
            key={key}
            required
            size="lg"
            type="number"
            min={key.startsWith("min_") ? 1 : 0}
            max={key.startsWith("min_") ? 1_000_000 : 1}
            step={key.startsWith("min_") ? 1 : "any"}
            label={t(`self.params.gate_${key}.name`)}
            value={Number.isNaN(gate[key]) ? "" : gate[key]}
            onChange={(event) =>
              changeGate({ ...gate, [key]: event.target.valueAsNumber })
            }
          />
        ))}
      </div>
    </div>
  );
}

import { useTranslation } from "react-i18next";
import { Title } from "@/shared/components/layout/Title";
import { CollapsibleSection } from "@/shared/components/ui/CollapsibleSection";
import { Divider } from "@/shared/components/ui/Divider";
import { Input } from "@/shared/components/ui/Input";
import { Select } from "@/shared/components/ui/Select";
import { choices } from "@/features/ct/lib/policy";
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

export function RecipeFields({
  recipe,
  capabilities,
  errors,
  changeRecipe,
}: {
  recipe: RecipeDocument;
  capabilities?: RecipeCapabilities | null;
  errors: Issue[];
  changeRecipe: (recipe: RecipeDocument) => void;
}) {
  const { t } = useTranslation("ct");
  const fieldError = (path: string) =>
    errors.find(
      (issue) => issue.path === path || issue.path === `/document${path}`,
    )?.message;
  const cpuProfiles = capabilities?.cpu_profiles ?? [
    "small",
    "medium",
    "large",
  ];
  const scoreSources: RecipeDocument["calibration"]["score_source"][] =
    recipe.flavor === "pytorch"
      ? ["raw_logit"]
      : ["decision_function", "predict_proba_logit"];
  const accelType = recipe.resources.accelerator_type ?? "none";
  const hasFileMappingError = errors.some((issue) =>
    /\/(workspace|inputs|outputs)\//.test(issue.path),
  );

  return (
    <div className="flex flex-col gap-page">
      <Divider />
      <div className={group}>
        <Title
          className="col-span-full"
          title={t("p4.setup")}
          description={t("p4.setupDescription")}
        />
        <Input
          required
          controlSize="lg"
          maxLength={80}
          label={t("self.params.title.name")}
          value={recipe.title}
          error={fieldError("/title")}
          onChange={(event) =>
            changeRecipe({ ...recipe, title: event.target.value })
          }
        />
        <Input
          required
          controlSize="lg"
          maxLength={64}
          pattern="[A-Za-z][A-Za-z0-9_]{0,63}"
          label={t("p4.algorithm")}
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
          options={cpuProfiles.map((profile) => ({
            value: profile,
            label: t(`p4.profiles.${profile}`),
          }))}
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
        <Input
          required
          controlSize="lg"
          type="number"
          min={60}
          max={3600}
          label={t("p4.runtime")}
          value={
            Number.isNaN(recipe.resources.max_runtime_seconds)
              ? ""
              : recipe.resources.max_runtime_seconds
          }
          error={fieldError("/resources/max_runtime_seconds")}
          onChange={(event) =>
            changeRecipe({
              ...recipe,
              resources: {
                ...recipe.resources,
                max_runtime_seconds: event.target.valueAsNumber,
              },
            })
          }
        />
        {capabilities?.gpu_enabled && recipe.flavor === "pytorch" && (
          <>
            <Select
              size="lg"
              label={t("p4.accelerator")}
              value={accelType}
              options={[
                { value: "none", label: t("p4.accelerators.none") },
                { value: "gpu", label: t("p4.accelerators.gpu") },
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
                  label: gpu.toUpperCase(),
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

      <CollapsibleSection
        title={t("ui.advancedFiles")}
        defaultOpen={hasFileMappingError}
        contentClassName="flex flex-col gap-page"
      >
        <div className={group}>
          {workspaceFiles.map((key) => (
            <Input
              key={key}
              required
              controlSize="lg"
              pattern={fileNamePattern}
              label={t(`p4.workspace.${key}`)}
              value={recipe.workspace[key]}
              error={fieldError(`/workspace/${key}`)}
              onChange={(event) =>
                changeRecipe({
                  ...recipe,
                  workspace: { ...recipe.workspace, [key]: event.target.value },
                })
              }
            />
          ))}
        </div>
        <Divider />
        <div className={group}>
          <h4 className="col-span-full text-style-heading text-color-foreground">
            {t("p4.inputs")}
          </h4>
          {recipe.inputs.map((input, index) => (
            <div key={input.role} className="contents">
              {(["file_name", "config_key"] as const).map((key) => (
                <Input
                  key={key}
                  required
                  controlSize="lg"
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
          <h4 className="col-span-full text-style-heading text-color-foreground">
            {t("p4.outputs")}
          </h4>
          {requiredOutputRoles.map((role) => (
            <Input
              key={role}
              required
              controlSize="lg"
              pattern={fileNamePattern}
              label={t(`p4.roles.${role}`)}
              value={recipe.outputs[role]}
              error={fieldError(`/outputs/${role}`)}
              onChange={(event) =>
                changeRecipe({
                  ...recipe,
                  outputs: { ...recipe.outputs, [role]: event.target.value },
                })
              }
            />
          ))}
          <Input
            controlSize="lg"
            required={recipe.flavor === "pytorch"}
            pattern={fileNamePattern}
            placeholder={t("p4.transformerPlaceholder")}
            label={
              recipe.flavor === "pytorch"
                ? t("p4.roles.transformer")
                : `${t("p4.roles.transformer")} (${t("setup.optional")})`
            }
            value={recipe.outputs.transformer ?? ""}
            error={fieldError("/outputs/transformer")}
            onChange={(event) => {
              const value = event.target.value;
              const nextOutputs = { ...recipe.outputs };
              if (value.trim()) nextOutputs.transformer = value;
              else delete nextOutputs.transformer;
              changeRecipe({ ...recipe, outputs: nextOutputs });
            }}
          />
        </div>
      </CollapsibleSection>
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
            controlSize="lg"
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

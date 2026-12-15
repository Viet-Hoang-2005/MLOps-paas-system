import { useTranslation } from "react-i18next";
import { Input } from "@/shared/components/ui/Input";
import { Select } from "@/shared/components/ui/Select";
import { choices } from "./policy";
import type { Issue, PolicyDocument, RecipeDocument } from "./types";

const workspaceFiles = [
  "entrypoint",
  "config_file",
  "requirements_file",
  "feature_schema_file",
] as const;

const gateNumbers = [
  "min_rows",
  "min_positives",
  "minimum_primary_improvement",
  "historical_max_primary_loss",
  "historical_max_recall_loss",
  "historical_max_brier_increase",
] as const;

const group = "grid min-w-0 gap-4 border-t border-border pt-4 sm:grid-cols-2";
const fileNamePattern = "(?!.*[.][.])[A-Za-z0-9_][A-Za-z0-9_.\\-]{0,63}";
const configKeyPattern = "(?!.*[.][.])[A-Za-z0-9_][A-Za-z0-9_.\\-]{0,127}";

export function RecipeFields({
  recipe,
  errors,
  changeRecipe,
}: {
  recipe: RecipeDocument;
  errors: Issue[];
  changeRecipe: (recipe: RecipeDocument) => void;
}) {
  const { t } = useTranslation("ct");
  const fieldError = (path: string) =>
    errors.find(
      (issue) => issue.path === path || issue.path === `/document${path}`,
    )?.message;
  return (
    <>
      <div className={group}>
        <h3 className="col-span-full text-style-heading">{t("p4.setup")}</h3>
        <Input
          required
          maxLength={80}
          label={t("self.params.title.name")}
          value={recipe.title}
          error={fieldError("/title")}
          onChange={(event) =>
            changeRecipe({ ...recipe, title: event.target.value })
          }
        />
        {workspaceFiles.map((key) => (
          <Input
            key={key}
            required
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
      <div className={group}>
        <h3 className="col-span-full text-style-heading">{t("p4.inputs")}</h3>
        {recipe.inputs.map((input, index) => (
          <div key={input.role} className="contents">
            {(["file_name", "config_key"] as const).map((key) => (
              <Input
                key={key}
                required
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
      <div className={group}>
        <h3 className="col-span-full text-style-heading">{t("p4.outputs")}</h3>
        {(
          Object.keys(recipe.outputs) as (keyof RecipeDocument["outputs"])[]
        ).map((role) => (
          <Input
            key={role}
            required
            pattern={fileNamePattern}
            label={t(`p4.roles.${role}`)}
            value={recipe.outputs[role] ?? ""}
            error={fieldError(`/outputs/${role}`)}
            onChange={(event) =>
              changeRecipe({
                ...recipe,
                outputs: { ...recipe.outputs, [role]: event.target.value },
              })
            }
          />
        ))}
      </div>
      <div className={group}>
        <h3 className="col-span-full text-style-heading">
          {t("p4.resources")}
        </h3>
        <Input
          label={t("p4.profile")}
          readOnly
          value={t("p4.profiles.medium")}
        />
        <Input
          required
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
      </div>
    </>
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
    <div className={group}>
      <h3 className="col-span-full text-style-heading">{t("runs.gate")}</h3>
      <Select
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
  );
}

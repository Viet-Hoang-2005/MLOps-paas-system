import { useTranslation } from "react-i18next";
import { Card } from "@/shared/components/ui/Card";
import { Callout } from "@/shared/components/feedback/Callout";
import { Select, type SelectOption } from "@/shared/components/ui/Select";

interface RuntimeField {
  key: "cpu" | "gpu" | "runtime" | "framework";
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
}

export function WorkspaceRuntimeControls({
  fields,
  locked,
  unavailable,
}: {
  fields: RuntimeField[];
  locked: boolean;
  unavailable: boolean;
}) {
  const { t } = useTranslation("training");
  const labels = {
    cpu: t("studio.cpu"),
    gpu: t("studio.gpu"),
    runtime: t("studio.runtime"),
    framework: t("studio.framework"),
  };
  return (
    <Card padding="sm" className="flex flex-col gap-section">
      <div className="grid gap-4 sm:grid-cols-1 lg:grid-cols-2">
        {fields.map(({ key, ...field }) => (
          <Select
            key={key}
            {...field}
            label={labels[key]}
            className="h-12 text-style-body"
            disabled={locked}
          />
        ))}
      </div>
      {unavailable && (
        <Callout
          variant="danger"
          description={t("studio.resourcesUnavailable")}
        />
      )}
    </Card>
  );
}

import type { ModelProject } from "@/features/projects/types";
import { Card } from "@/shared/components/ui/Card";
import { CopyButton } from "@/shared/components/ui/CopyButton";
import { Title } from "@/shared/components/layout/Title";
import { useTranslation } from "react-i18next";

export function ModelEndpoint({ model }: { model: ModelProject }) {
  const { t } = useTranslation("overview");
  const endpointUrl = model.endpoint_url || model.active_endpoint?.url || "";

  return (
    <Card as="section" padding="lg" className="space-y-4">
      <Title
        title={t("workflow.modelEndpoint")}
        subtitle={t("workflow.modelEndpointHint")}
      />
      <div className="flex flex-col gap-3 rounded-surface border border-border bg-muted/30 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <span className="shrink-0 text-style-body-strong uppercase text-color-muted-foreground">
            {t("workflow.apiUrl")}
          </span>
          <code className="min-w-0 flex-1 select-all break-all font-mono text-style-body font-medium text-color-foreground">
            {endpointUrl}
          </code>
        </div>
        <CopyButton
          value={endpointUrl}
          size="sm"
          variant="secondary"
          label={t("actions.copy", { ns: "common" })}
          copiedLabel={t("workflow.copied")}
          toastMessage={t("workflow.endpointCopied")}
          disabled={!endpointUrl}
          className="shrink-0"
        />
      </div>
    </Card>
  );
}

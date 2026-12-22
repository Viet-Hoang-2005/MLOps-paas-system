import {
  deriveSampleFeatures,
  deriveVersionEndpointUrl,
} from "@/features/overview/endpointHelpers";
import { useRunningAttributes } from "@/features/projects/hooks/useProjectAssets";
import type { ModelProject } from "@/features/projects/types";
import { Callout } from "@/shared/components/feedback/Callout";
import { Title } from "@/shared/components/layout/Title";
import { Badge } from "@/shared/components/ui/Badge";
import { Card } from "@/shared/components/ui/Card";
import { CopyButton } from "@/shared/components/ui/CopyButton";
import { SegmentedControl } from "@/shared/components/ui/SegmentedControl";
import { CodeBlock } from "@/shared/components/viewers/CodeBlock";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

export function ModelEndpoint({ model }: { model: ModelProject }) {
  const { t } = useTranslation("overview");
  const [snippetLang, setSnippetLang] = useState<"curl" | "python">("curl");

  const championUrl = model.endpoint_url || model.active_endpoint?.url || "";
  const versionId = model.active_endpoint?.version_id;
  const versionUrl = deriveVersionEndpointUrl(championUrl, versionId);

  const attributes = useRunningAttributes(
    model.id,
    versionId,
    Boolean(versionId),
  );

  const samplePayload = useMemo(() => {
    const schema = attributes.data?.input_schema as
      | Record<string, unknown>
      | undefined;
    return JSON.stringify({ features: deriveSampleFeatures(schema) }, null, 2);
  }, [attributes.data?.input_schema]);

  const isPrivate = model.access_mode === "private";
  const curlSnippet = [
    `curl -X POST "${championUrl}" \\`,
    `  -H "Content-Type: application/json" \\`,
    ...(isPrivate ? [`  -H "X-API-Key: <YOUR_API_KEY>" \\`] : []),
    `  -d '${samplePayload.replace(/\n\s*/g, " ")}'`,
  ].join("\n");

  const pythonSnippet = [
    "import requests",
    "",
    `url = "${championUrl}"`,
    `headers = {${isPrivate ? '"X-API-Key": "<YOUR_API_KEY>"' : ""}}`,
    `payload = ${samplePayload}`,
    "response = requests.post(url, json=payload, headers=headers, timeout=30)",
    "print(response.json())",
  ].join("\n");

  return (
    <div className="flex flex-col gap-page">
      <Card as="section" padding="lg" className="flex flex-col gap-page">
        <Title
          title={t("workflow.modelEndpoint")}
          subtitle={t("workflow.modelEndpointHint")}
          action={
            <Badge variant={isPrivate ? "info" : "success"}>
              {t(`fields.${model.access_mode}`, { ns: "common" })}
            </Badge>
          }
        />

        <Callout
          variant={isPrivate ? "info" : "success"}
          description={t(
            isPrivate
              ? "workflow.authNoticePrivate"
              : "workflow.authNoticePublic",
          )}
        />

        <div className="flex flex-col gap-group">
          <div className="flex flex-col gap-inline rounded-surface border border-border bg-muted/30 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-style-body-strong text-color-foreground">
                  {t("workflow.championEndpoint")}
                </p>
                <p className="text-style-caption text-color-muted-foreground">
                  {t("workflow.championEndpointDesc")}
                </p>
              </div>
              <CopyButton
                value={championUrl}
                size="sm"
                variant="secondary"
                label={t("actions.copy", { ns: "common" })}
                copiedLabel={t("workflow.copied")}
                toastMessage={t("workflow.endpointCopied")}
                disabled={!championUrl}
              />
            </div>
            <code className="block select-all break-all font-mono text-style-caption text-color-foreground">
              {championUrl || "—"}
            </code>
          </div>

          {versionUrl && (
            <div className="flex flex-col gap-inline rounded-surface border border-border bg-muted/30 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-style-body-strong text-color-foreground">
                    {t("workflow.versionEndpoint")}
                  </p>
                  <p className="text-style-caption text-color-muted-foreground">
                    {t("workflow.versionEndpointDesc")}
                  </p>
                </div>
                <CopyButton
                  value={versionUrl}
                  size="sm"
                  variant="secondary"
                  label={t("actions.copy", { ns: "common" })}
                  copiedLabel={t("workflow.copied")}
                  toastMessage={t("workflow.endpointCopied")}
                />
              </div>
              <code className="block select-all break-all font-mono text-style-caption text-color-foreground">
                {versionUrl}
              </code>
            </div>
          )}
        </div>
      </Card>

      <Card as="section" padding="lg" className="flex flex-col gap-section">
        <Title
          title={t("workflow.codeExamples")}
          action={
            <SegmentedControl
              value={snippetLang}
              onChange={(next) => setSnippetLang(next)}
              options={[
                { value: "curl", label: t("workflow.curlLabel") },
                { value: "python", label: t("workflow.pythonLabel") },
              ]}
            />
          }
        />
        <CodeBlock
          copyValue={snippetLang === "curl" ? curlSnippet : pythonSnippet}
        >
          {snippetLang === "curl" ? curlSnippet : pythonSnippet}
        </CodeBlock>
      </Card>

      <Card as="section" padding="lg" className="flex flex-col gap-section">
        <Title title={t("workflow.samplePayload")} />
        <CodeBlock copyValue={samplePayload}>{samplePayload}</CodeBlock>
      </Card>
    </div>
  );
}

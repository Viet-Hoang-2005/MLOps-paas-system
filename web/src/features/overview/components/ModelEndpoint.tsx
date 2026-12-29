import {
  deriveProjectEndpointUrl,
  deriveSampleFeatures,
} from "@/features/overview/endpointHelpers";
import { useRunningAttributes } from "@/features/projects/hooks/useProjectAssets";
import type { ModelProject } from "@/features/projects/types";
import { ResourceId } from "@/shared/components/data-display/ResourceId";
import { BaseDialog } from "@/shared/components/dialogs/BaseDialog";
import { Title } from "@/shared/components/layout/Title";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { CopyButton } from "@/shared/components/ui/CopyButton";
import { SegmentedControl } from "@/shared/components/ui/SegmentedControl";
import { CodeBlock } from "@/shared/components/viewers/CodeBlock";
import { CircleHelp } from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

function renderSyntaxValue(value: unknown) {
  if (typeof value === "number" || typeof value === "boolean") {
    return (
      <span className="text-color-syntax-number">{String(value)}</span>
    );
  }
  return (
    <span className="text-color-syntax-string">{JSON.stringify(value)}</span>
  );
}

export function ModelEndpoint({ model }: { model: ModelProject }) {
  const { t } = useTranslation("overview");
  const { t: tCommon } = useTranslation("common");
  const [helpOpen, setHelpOpen] = useState(false);
  const [snippetLang, setSnippetLang] = useState<"curl" | "python">("curl");

  const rawEndpointUrl = model.endpoint_url || model.active_endpoint?.url || "";
  const championUrl = deriveProjectEndpointUrl(rawEndpointUrl, model.id);
  const versionId = model.active_endpoint?.version_id;

  const attributes = useRunningAttributes(
    model.id,
    versionId,
    Boolean(versionId),
  );

  const sampleFeatures = useMemo(() => {
    const schema = attributes.data?.input_schema as
      | Record<string, unknown>
      | undefined;
    return deriveSampleFeatures(schema);
  }, [attributes.data?.input_schema]);

  const featureEntries = useMemo(
    () => Object.entries(sampleFeatures),
    [sampleFeatures],
  );

  const samplePayload = useMemo(
    () => JSON.stringify({ features: sampleFeatures }, null, 2),
    [sampleFeatures],
  );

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
    `API_URL = "${championUrl}"`,
    ...(isPrivate ? ['API_KEY = "<YOUR_API_KEY>"'] : []),
    "",
    "headers = {",
    ...(isPrivate ? ['    "X-API-Key": API_KEY,'] : []),
    '    "Content-Type": "application/json",',
    "}",
    "",
    `payload = ${samplePayload}`,
    "",
    "response = requests.post(API_URL, json=payload, headers=headers, timeout=30)",
    "print(response.json())",
  ].join("\n");

  return (
    <>
      <Card as="section" padding="lg" gap="group">
        <Title
          title={t("workflow.modelEndpoint")}
          subtitle={t("workflow.modelEndpointHint")}
          badge={
            <Badge variant={isPrivate ? "info" : "success"}>
              {tCommon(`fields.${model.access_mode}`)}
            </Badge>
          }
          action={
            <Button
              type="button"
              size="sm"
              variant="secondary"
              icon={<CircleHelp className="h-4 w-4" />}
              onClick={() => setHelpOpen(true)}
            >
              {t("workflow.help")}
            </Button>
          }
        />

        <div className="flex flex-col gap-inline rounded-surface border border-border bg-muted/30 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-style-heading text-color-foreground">
                {t("workflow.championEndpoint")}
              </p>
              {model.active_endpoint?.deployment_display_name && (
                <Badge variant="neutral">
                  {model.active_endpoint.deployment_display_name}
                </Badge>
              )}
              {model.active_endpoint?.deployment_id && (
                <ResourceId
                  value={model.active_endpoint.deployment_id}
                  maxLength={8}
                />
              )}
            </div>
            <CopyButton
              value={championUrl}
              size="sm"
              variant="secondary"
              label={tCommon("actions.copy")}
              copiedLabel={t("workflow.copied")}
              toastMessage={t("workflow.endpointCopied")}
              disabled={!championUrl}
            />
          </div>
          <code className="block select-all break-all font-mono text-style-body text-color-foreground">
            {championUrl || "—"}
          </code>
        </div>
      </Card>

      {helpOpen && (
        <BaseDialog
          title={t("workflow.codeExamples")}
          description={t("workflow.modelEndpointHint")}
          className="w-[min(94vw,48rem)]"
          onClose={() => setHelpOpen(false)}
          footer={
            <Button
              type="button"
              variant="secondary"
              onClick={() => setHelpOpen(false)}
            >
              {tCommon("actions.close")}
            </Button>
          }
        >
          <div className="flex flex-col gap-section">
            <div className="flex items-center justify-between gap-2">
              <SegmentedControl
                value={snippetLang}
                onChange={(next) => setSnippetLang(next)}
                options={[
                  { value: "python", label: t("workflow.pythonLabel") },
                  { value: "curl", label: t("workflow.curlLabel") },
                ]}
              />

              <Badge variant={isPrivate ? "info" : "success"}>
                {tCommon(`fields.${model.access_mode}`)}
              </Badge>
            </div>

            {snippetLang === "curl" ? (
              <CodeBlock
                tone="terminal"
                copyValue={curlSnippet}
                preClassName="max-h-none"
              >
                <span className="text-color-syntax-function">curl</span>{" "}
                <span className="text-color-syntax-keyword">-X</span>{" "}
                <span className="text-color-syntax-type">POST</span>{" "}
                <span className="text-color-syntax-string">
                  "{championUrl}"
                </span>{" "}
                \{"\n"}
                {"  "}
                <span className="text-color-syntax-keyword">-H</span>{" "}
                <span className="text-color-syntax-string">
                  "Content-Type: application/json"
                </span>{" "}
                \{"\n"}
                {isPrivate && (
                  <>
                    {"  "}
                    <span className="text-color-syntax-keyword">-H</span>{" "}
                    <span className="text-color-syntax-string">
                      "X-API-Key: &lt;YOUR_API_KEY&gt;"
                    </span>{" "}
                    \{"\n"}
                  </>
                )}
                {"  "}
                <span className="text-color-syntax-keyword">-d</span>{" "}
                <span className="text-color-syntax-string">
                  '{samplePayload.replace(/\n\s*/g, " ")}'
                </span>
              </CodeBlock>
            ) : (
              <CodeBlock
                tone="terminal"
                copyValue={pythonSnippet}
                preClassName="max-h-none"
              >
                <span className="text-color-syntax-keyword">import</span>{" "}
                <span className="text-color-syntax-type">requests</span>
                {"\n\n"}
                <span className="text-color-syntax-property">API_URL</span> ={" "}
                <span className="text-color-syntax-string">
                  "{championUrl}"
                </span>
                {"\n"}
                {isPrivate && (
                  <>
                    <span className="text-color-syntax-property">API_KEY</span>{" "}
                    ={" "}
                    <span className="text-color-syntax-string">
                      "&lt;YOUR_API_KEY&gt;"
                    </span>
                    {"\n"}
                  </>
                )}
                {"\n"}
                <span className="text-color-syntax-variable">headers</span> ={" "}
                {"{\n"}
                {isPrivate && (
                  <>
                    {"    "}
                    <span className="text-color-syntax-string">
                      "X-API-Key"
                    </span>
                    :{" "}
                    <span className="text-color-syntax-property">API_KEY</span>,
                    {"\n"}
                  </>
                )}
                {"    "}
                <span className="text-color-syntax-string">
                  "Content-Type"
                </span>
                :{" "}
                <span className="text-color-syntax-string">
                  "application/json"
                </span>
                ,{"\n"}
                {"}\n\n"}
                <span className="text-color-syntax-variable">payload</span> ={" "}
                {"{\n"}
                {"    "}
                <span className="text-color-syntax-string">"features"</span>:{" "}
                {"{\n"}
                {featureEntries.map(([key, val], idx) => (
                  <Fragment key={key}>
                    {"        "}
                    <span className="text-color-syntax-string">
                      {JSON.stringify(key)}
                    </span>
                    : {renderSyntaxValue(val)}
                    {idx < featureEntries.length - 1 ? "," : ""}
                    {"\n"}
                  </Fragment>
                ))}
                {"    }\n"}
                {"}\n\n"}
                <span className="text-color-syntax-variable">response</span> ={" "}
                <span className="text-color-syntax-variable">requests</span>.
                <span className="text-color-syntax-function">post</span>(
                <span className="text-color-syntax-property">API_URL</span>,{" "}
                <span className="text-color-syntax-variable">json</span>=
                <span className="text-color-syntax-variable">payload</span>,{" "}
                <span className="text-color-syntax-variable">headers</span>=
                <span className="text-color-syntax-variable">headers</span>,{" "}
                <span className="text-color-syntax-variable">timeout</span>=
                <span className="text-color-syntax-number">30</span>)
                {"\n"}
                <span className="text-color-syntax-function">print</span>(
                <span className="text-color-syntax-variable">response</span>.
                <span className="text-color-syntax-function">json</span>())
              </CodeBlock>
            )}
          </div>
        </BaseDialog>
      )}
    </>
  );
}

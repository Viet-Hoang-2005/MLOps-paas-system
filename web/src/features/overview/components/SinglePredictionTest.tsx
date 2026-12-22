import { predictWithModelProject } from "@/features/overview/api/predictionApi";
import {
  deriveSampleFeatures,
  deriveVersionEndpointUrl,
} from "@/features/overview/endpointHelpers";
import { useRunningAttributes } from "@/features/projects/hooks/useProjectAssets";
import type { ModelProject } from "@/features/projects/types";
import { getApiErrorMessage } from "@/shared/api/errors";
import { Callout } from "@/shared/components/feedback/Callout";
import { Title } from "@/shared/components/layout/Title";
import { Badge } from "@/shared/components/ui/Badge";
import { Button } from "@/shared/components/ui/Button";
import { Card } from "@/shared/components/ui/Card";
import { Select } from "@/shared/components/ui/Select";
import { TextArea } from "@/shared/components/ui/TextArea";
import { CodeBlock } from "@/shared/components/viewers/CodeBlock";
import { formatNumber } from "@/shared/i18n/formatters";
import { SendHorizontal } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

export function SinglePredictionTest({ model }: { model: ModelProject }) {
  const { t, i18n } = useTranslation("overview");
  const championUrl = model.endpoint_url || model.active_endpoint?.url || "";
  const versionId = model.active_endpoint?.version_id;
  const versionUrl = deriveVersionEndpointUrl(championUrl, versionId);

  const attributes = useRunningAttributes(
    model.id,
    versionId,
    Boolean(versionId),
  );

  const [targetEndpoint, setTargetEndpoint] = useState<"champion" | "version">(
    "champion",
  );
  const [draftPayload, setDraftPayload] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    json: string;
    latencyMs: number;
  } | null>(null);

  const defaultPayload = useMemo(() => {
    const schema = attributes.data?.input_schema as
      | Record<string, unknown>
      | undefined;
    return JSON.stringify(deriveSampleFeatures(schema), null, 2);
  }, [attributes.data?.input_schema]);

  const payloadText = draftPayload ?? defaultPayload;

  const activeUrl =
    targetEndpoint === "version" && versionUrl ? versionUrl : championUrl;

  const handleSubmit = async () => {
    setError(null);
    setResult(null);
    if (!activeUrl) {
      setError(t("testingPage.endpointRequired"));
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(payloadText);
    } catch {
      setError(t("testingPage.invalidJson"));
      return;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      setError(t("testingPage.invalidJson"));
      return;
    }
    setSubmitting(true);
    const started = performance.now();
    try {
      const response = await predictWithModelProject(
        activeUrl,
        parsed as Record<string, unknown>,
      );
      const latencyMs = Math.round(performance.now() - started);
      setResult({
        json: JSON.stringify(response, null, 2),
        latencyMs,
      });
    } catch (err) {
      setError(getApiErrorMessage(err, t("testingPage.predictionFailed")));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card as="section" padding="lg" className="flex flex-col gap-page">
      <Title
        title={t("testingPage.singleTitle")}
        description={t("testingPage.singleDescription")}
      />

      {versionUrl && (
        <div className="max-w-sm">
          <Select
            size="md"
            label={t("testingPage.endpointSelect")}
            value={targetEndpoint}
            onChange={(value) =>
              setTargetEndpoint(value as "champion" | "version")
            }
            options={[
              { value: "champion", label: t("workflow.championEndpoint") },
              { value: "version", label: t("workflow.versionEndpoint") },
            ]}
          />
        </div>
      )}

      <TextArea
        label={t("testingPage.jsonPayload")}
        value={payloadText}
        onChange={setDraftPayload}
        rows={8}
        className="font-mono"
      />

      {error && <Callout variant="danger" description={error} />}

      <div className="flex justify-end">
        <Button
          type="button"
          size="md"
          icon={<SendHorizontal className="h-4 w-4" />}
          loading={submitting}
          disabled={submitting || !activeUrl}
          onClick={() => void handleSubmit()}
        >
          {t("testingPage.sendRequest")}
        </Button>
      </div>

      {result && (
        <div className="flex flex-col gap-group border-t border-border pt-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-style-body-strong text-color-foreground">
              {t("testingPage.response")}
            </h3>
            <Badge variant="success">
              {`${t("testingPage.latency")}: ${formatNumber(result.latencyMs, i18n.language)} ms`}
            </Badge>
          </div>
          <CodeBlock copyValue={result.json}>{result.json}</CodeBlock>
        </div>
      )}
    </Card>
  );
}

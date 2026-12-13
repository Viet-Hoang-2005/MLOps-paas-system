import type { ModelAttributesResponse } from "@/shared/api/catalogApi";
import { getApiErrorMessage } from "@/shared/api/errors";
import { CodeBlock } from "@/shared/components/CodeBlock";
import { ConfirmDialog } from "@/shared/components/ConfirmDialog";
import { FeatureImportanceCard } from "@/shared/components/model-attributes/FeatureImportanceCard";
import { HyperparametersCard } from "@/shared/components/model-attributes/HyperparametersCard";
import { InputSchemaCard } from "@/shared/components/model-attributes/InputSchemaCard";
import { InsightsCard } from "@/shared/components/model-attributes/InsightsCard";
import { LabelMappingCard } from "@/shared/components/model-attributes/LabelMappingCard";
import { MetricsCard } from "@/shared/components/model-attributes/MetricsCard";
import { Title } from "@/shared/components/Title";
import { toast } from "@/shared/lib/toastStore";
import {
  removePreviewAsset,
  type PreviewSingleAssetKind,
} from "@/features/projects/api/previewApi";
import { overviewQueryKeys } from "@/features/overview/queryKeys";
import { previewKeys } from "@/features/projects/hooks/usePreview";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  Gauge,
  Layers,
  ListTree,
  SlidersHorizontal,
  Table as TableIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  AttributeDropzoneCard,
  AttributeMissingVersionCard,
} from "./AttributeEmptyStateCards";

export interface ModelAttributesViewProps {
  attributes?: ModelAttributesResponse | null;
  projectId: string;
  versionId?: string;
  isPreview?: boolean;
}

export function ModelAttributesView({
  attributes,
  projectId,
  versionId,
  isPreview = false,
}: ModelAttributesViewProps) {
  const { t } = useTranslation("overview");
  const { t: tCommon } = useTranslation("common");
  const client = useQueryClient();
  const [removingAttribute, setRemovingAttribute] = useState<{
    kind: PreviewSingleAssetKind;
    title: string;
  } | null>(null);

  const metrics = attributes?.metrics ?? null;
  const params = attributes?.params ?? null;
  const insights = attributes?.insights ?? null;
  const featureImportance = attributes?.feature_importance ?? null;
  const labelMapping = attributes?.label_mapping ?? null;
  const inputSchema = attributes?.input_schema ?? null;

  const handleRefresh = async () => {
    await client.invalidateQueries({
      queryKey: overviewQueryKeys.attributes(
        projectId,
        isPreview ? "preview" : (versionId ?? ""),
      ),
    });
    await client.invalidateQueries({
      queryKey: previewKeys.detail(projectId),
    });
  };

  const removeMutation = useMutation({
    mutationFn: async (kind: PreviewSingleAssetKind) => {
      return await removePreviewAsset(projectId, kind);
    },
    onSuccess: (_, kind) => {
      const removedTitle = removingAttribute?.title || kind;
      setRemovingAttribute(null);
      toast.success(t("workflow.attributeRemoved", { name: removedTitle }));
      void handleRefresh();
    },
    onError: (err) => {
      setRemovingAttribute(null);
      toast.error(getApiErrorMessage(err, t("workflow.removeFailed")));
    },
  });

  const getArtifactFilename = (kind: string): string | undefined => {
    return attributes?.artifacts?.find((a) => a.kind === kind)?.name;
  };

  const renderEmptyState = (
    kind: PreviewSingleAssetKind,
    title: string,
    hint: string,
    icon: ReactNode,
  ) =>
    isPreview ? (
      <AttributeDropzoneCard
        kind={kind}
        accept=".json"
        title={title}
        hint={hint}
        icon={icon}
        projectId={projectId}
        onSuccess={handleRefresh}
      />
    ) : (
      <AttributeMissingVersionCard
        title={title}
        hint={t("workflow.missingAttributeInVersionHint")}
        icon={icon}
        projectId={projectId}
        versionId={versionId}
      />
    );

  return (
    <div role="tabpanel" className="space-y-6">
      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-2">
        <FeatureImportanceCard
          featureImportance={featureImportance}
          insights={insights}
          summarySource={attributes?.summary_sources?.feature_importance}
          filename={
            getArtifactFilename("feature_importance") ||
            getArtifactFilename("insights")
          }
          onRequestRemove={
            isPreview
              ? () =>
                  setRemovingAttribute({
                    kind: "feature_importance",
                    title: tCommon("modelAttributes.featureImportanceTitle"),
                  })
              : undefined
          }
          emptyState={renderEmptyState(
            "feature_importance",
            tCommon("modelAttributes.featureImportanceTitle"),
            tCommon("modelAttributes.featureImportanceHint"),
            <BarChart3 className="h-5 w-5 text-color-primary" />,
          )}
        />
        <LabelMappingCard
          labelMapping={labelMapping}
          filename={
            labelMapping?.filename || getArtifactFilename("label_mapping")
          }
          onRequestRemove={
            isPreview
              ? () =>
                  setRemovingAttribute({
                    kind: "label_mapping",
                    title: tCommon("modelAttributes.labelMappingTitle"),
                  })
              : undefined
          }
          emptyState={renderEmptyState(
            "label_mapping",
            tCommon("modelAttributes.labelMappingTitle"),
            tCommon("modelAttributes.labelMappingHint"),
            <ListTree className="h-5 w-5 text-color-primary" />,
          )}
        />
      </div>

      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-2">
        <MetricsCard
          metrics={metrics}
          summarySources={attributes?.summary_sources?.metrics}
          filename={getArtifactFilename("metrics")}
          onRequestRemove={
            isPreview
              ? () =>
                  setRemovingAttribute({
                    kind: "metrics",
                    title: tCommon("modelAttributes.metricsTitle"),
                  })
              : undefined
          }
          emptyState={renderEmptyState(
            "metrics",
            tCommon("modelAttributes.metricsTitle"),
            tCommon("modelAttributes.metricsHint"),
            <Gauge className="h-5 w-5 text-color-primary" />,
          )}
        />
        <HyperparametersCard
          params={params}
          summarySources={attributes?.summary_sources?.params}
          filename={getArtifactFilename("params")}
          onRequestRemove={
            isPreview
              ? () =>
                  setRemovingAttribute({
                    kind: "params",
                    title: tCommon("modelAttributes.paramsTitle"),
                  })
              : undefined
          }
          emptyState={renderEmptyState(
            "params",
            tCommon("modelAttributes.paramsTitle"),
            tCommon("modelAttributes.paramsHint"),
            <SlidersHorizontal className="h-5 w-5 text-color-primary" />,
          )}
        />
      </div>

      <InputSchemaCard
        inputSchema={inputSchema}
        filename={inputSchema?.filename || getArtifactFilename("input_schema")}
        onRequestRemove={
          isPreview
            ? () =>
                setRemovingAttribute({
                  kind: "input_schema",
                  title: tCommon("modelAttributes.inputSchemaTitle"),
                })
            : undefined
        }
        emptyState={renderEmptyState(
          "input_schema",
          tCommon("modelAttributes.inputSchemaTitle"),
          tCommon("modelAttributes.inputSchemaHint"),
          <TableIcon className="h-5 w-5 text-color-primary" />,
        )}
      />

      <InsightsCard
        insights={insights}
        summarySource={attributes?.summary_sources?.model_insights}
        filename={
          getArtifactFilename("model_insights") ||
          getArtifactFilename("insights")
        }
        onRequestRemove={
          isPreview
            ? () =>
                setRemovingAttribute({
                  kind: "model_insights",
                  title: tCommon("modelAttributes.insightsTitle"),
                })
            : undefined
        }
        emptyState={renderEmptyState(
          "model_insights",
          tCommon("modelAttributes.insightsTitle"),
          tCommon("modelAttributes.insightsHint"),
          <Layers className="h-5 w-5 text-color-primary" />,
        )}
      />

      {(["model_insights", "feature_importance"] as const).map((kind) =>
        attributes?.summary_sources?.[kind] === "registered" &&
        attributes.supplemental_summaries?.[kind] !== undefined ? (
          <section key={kind} className="space-y-3">
            <Title
              title={`${tCommon(
                kind === "model_insights"
                  ? "modelAttributes.insightsTitle"
                  : "modelAttributes.featureImportanceTitle",
              )} · ${tCommon("modelAttributes.supplementalSource")}`}
            />
            <CodeBlock>
              {JSON.stringify(attributes.supplemental_summaries[kind], null, 2)}
            </CodeBlock>
          </section>
        ) : null,
      )}

      <ConfirmDialog
        open={Boolean(removingAttribute)}
        title={t("workflow.removeAttributeConfirmTitle", {
          name: removingAttribute?.title,
        })}
        description={t("workflow.removeAttributeConfirmDesc", {
          name: removingAttribute?.title,
        })}
        confirmText={t("workflow.removeAttribute")}
        tone="danger"
        loading={removeMutation.isPending}
        onCancel={() => setRemovingAttribute(null)}
        onConfirm={() => {
          if (removingAttribute) {
            removeMutation.mutate(removingAttribute.kind);
          }
        }}
      />
    </div>
  );
}

export default ModelAttributesView;

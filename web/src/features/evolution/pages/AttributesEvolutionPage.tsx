import { useRunningAttributes } from "@/features/projects/hooks/useProjectAssets";
import type { ModelVersion } from "@/features/evolution/types";
import { FeatureImportanceCard } from "@/shared/components/model-attributes/FeatureImportanceCard";
import { HyperparametersCard } from "@/shared/components/model-attributes/HyperparametersCard";
import { InputSchemaCard } from "@/shared/components/model-attributes/InputSchemaCard";
import { InsightsCard } from "@/shared/components/model-attributes/InsightsCard";
import { LabelMappingCard } from "@/shared/components/model-attributes/LabelMappingCard";
import { MetricsCard } from "@/shared/components/model-attributes/MetricsCard";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { AttributeDropzoneCard } from "@/features/evolution/components/AttributeDropzone";
import {
  BarChart2,
  Database,
  Gauge,
  Lightbulb,
  SlidersHorizontal,
  Tags,
} from "lucide-react";
import { useTranslation } from "react-i18next";

export interface AttributesEvolutionPageProps {
  projectId: string;
  version: ModelVersion;
}

export function AttributesEvolutionPage({
  projectId,
  version,
}: AttributesEvolutionPageProps) {
  const { t } = useTranslation("evolution");
  const { t: tCommon } = useTranslation("common");

  const { data: attributes, isLoading } = useRunningAttributes(
    projectId,
    version.id,
  );

  const metrics =
    attributes?.metrics ??
    (Object.keys(version.metrics_summary || {}).length > 0
      ? version.metrics_summary
      : null);

  const params =
    attributes?.params ??
    (Object.keys(version.params_summary || {}).length > 0
      ? version.params_summary
      : null);

  const insights =
    attributes?.insights ??
    ((version.insights_summary?.items?.length ?? 0) > 0
      ? version.insights_summary
      : null);

  const featureImportance = attributes?.feature_importance ?? null;
  const labelMapping = attributes?.label_mapping ?? null;
  const inputSchema = attributes?.input_schema ?? null;

  const getArtifactFilename = (kind: string): string | undefined => {
    return (
      attributes?.artifacts?.find((a) => a.kind === kind)?.name ||
      version.artifacts.find((a) => a.kind === kind)?.name
    );
  };

  if (isLoading && !attributes) {
    return (
      <Placeholder className="min-h-80">
        <Loading
          size="lg"
          text={t("workspace.loading", "Loading attributes...")}
        />
      </Placeholder>
    );
  }

  return (
    <div className="flex flex-col gap-page">
      <div className="grid grid-cols-1 items-stretch gap-page lg:grid-cols-2">
        <FeatureImportanceCard
          featureImportance={featureImportance}
          insights={insights}
          summarySource={attributes?.summary_sources?.feature_importance}
          filename={
            getArtifactFilename("feature_importance") ||
            getArtifactFilename("insights")
          }
          emptyState={
            <AttributeDropzoneCard
              kind="feature_importance"
              title={tCommon("modelAttributes.featureImportanceTitle")}
              hint={tCommon("modelAttributes.featureImportanceHint")}
              icon={<BarChart2 className="h-5 w-5 text-color-primary" />}
              versionId={version.id}
              projectId={projectId}
            />
          }
        />

        <LabelMappingCard
          labelMapping={labelMapping}
          filename={getArtifactFilename("label_mapping")}
          emptyState={
            <AttributeDropzoneCard
              kind="label_mapping"
              title={tCommon("modelAttributes.labelMappingTitle")}
              hint={tCommon("modelAttributes.labelMappingHint")}
              icon={<Tags className="h-5 w-5 text-color-primary" />}
              versionId={version.id}
              projectId={projectId}
            />
          }
        />
      </div>

      <div className="grid grid-cols-1 items-stretch gap-page lg:grid-cols-2">
        <InputSchemaCard
          inputSchema={inputSchema}
          filename={getArtifactFilename("input_schema")}
          emptyState={
            <AttributeDropzoneCard
              kind="input_schema"
              title={tCommon("modelAttributes.inputSchemaTitle")}
              hint={tCommon("modelAttributes.inputSchemaHint")}
              icon={<Database className="h-5 w-5 text-color-primary" />}
              versionId={version.id}
              projectId={projectId}
            />
          }
        />

        <InsightsCard
          insights={insights}
          filename={getArtifactFilename("model_insights")}
          emptyState={
            <AttributeDropzoneCard
              kind="model_insights"
              title={tCommon("modelAttributes.insightsTitle")}
              hint={tCommon("modelAttributes.insightsHint")}
              icon={<Lightbulb className="h-5 w-5 text-color-primary" />}
              versionId={version.id}
              projectId={projectId}
            />
          }
        />
      </div>

      <div className="grid grid-cols-1 items-stretch gap-page lg:grid-cols-2">
        <MetricsCard
          metrics={metrics}
          summarySources={attributes?.summary_sources?.metrics}
          filename={getArtifactFilename("metrics")}
          emptyState={
            <AttributeDropzoneCard
              kind="metrics"
              title={tCommon("modelAttributes.metricsTitle")}
              hint={tCommon("modelAttributes.metricsHint")}
              icon={<Gauge className="h-5 w-5 text-color-primary" />}
              versionId={version.id}
              projectId={projectId}
            />
          }
        />

        <HyperparametersCard
          params={params}
          summarySources={attributes?.summary_sources?.params}
          filename={getArtifactFilename("params")}
          emptyState={
            <AttributeDropzoneCard
              kind="params"
              title={tCommon("modelAttributes.paramsTitle")}
              hint={tCommon("modelAttributes.paramsHint")}
              icon={
                <SlidersHorizontal className="h-5 w-5 text-color-primary" />
              }
              versionId={version.id}
              projectId={projectId}
            />
          }
        />
      </div>
    </div>
  );
}

export { AttributesEvolutionPage as EvolutionAttributesTab };

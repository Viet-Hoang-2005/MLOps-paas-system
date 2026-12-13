import { ModelAttributesView } from "@/features/overview/components/ModelAttributesView";
import type { ModelAttributesResponse } from "@/shared/types/modelAttributes";
import { Loading } from "@/shared/components/feedback/Loading";
import { Placeholder } from "@/shared/components/feedback/Placeholder";
import { useTranslation } from "react-i18next";

export interface AttributesOverviewPageProps {
  modelId: string;
  effectiveVersionId?: string;
  isPreview?: boolean;
  attributes?: ModelAttributesResponse | null;
  isLoading: boolean;
  isError?: boolean;
  onRetry?: () => void;
}

export function AttributesOverviewPage({
  modelId,
  effectiveVersionId,
  isPreview,
  attributes,
  isLoading,
  isError,
  onRetry,
}: AttributesOverviewPageProps) {
  const { t } = useTranslation("overview");

  if (isLoading && !attributes) {
    return (
      <Placeholder role="tabpanel" className="min-h-105 flex-1">
        <Loading size="lg" text={t("workflow.loadingAttributes")} />
      </Placeholder>
    );
  }

  if (isError && !attributes) {
    return (
      <Placeholder
        variant="error"
        role="tabpanel"
        className="min-h-105 flex-1"
        description={t(
          "workflow.loadAttributesFailed",
          "Failed to load model attributes.",
        )}
        onRetry={onRetry}
      />
    );
  }

  return (
    <ModelAttributesView
      attributes={attributes}
      projectId={modelId}
      versionId={effectiveVersionId}
      isPreview={isPreview}
    />
  );
}

export default AttributesOverviewPage;

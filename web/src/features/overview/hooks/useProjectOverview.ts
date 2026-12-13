import { useModelProject } from "@/features/projects/hooks/useModelProject";
import {
  useRunningAttributes,
  useRunningSource,
  useSnapshotText,
} from "@/features/projects/hooks/useProjectAssets";
import { usePreview } from "@/features/projects/hooks/usePreview";
export function useProjectOverview(modelId: string | undefined, tab: string) {
  const project = useModelProject(modelId);
  const model = project.data;
  const hasRunning = model?.active_endpoint?.deployment_status === "succeeded";
  const isPreview = Boolean(model) && !hasRunning;
  const effectiveVersionId = hasRunning
    ? model?.active_endpoint?.version_id
    : undefined;

  const source = useRunningSource(
    hasRunning && tab === "code" ? modelId : undefined,
    effectiveVersionId,
  );
  const reference = useSnapshotText(
    modelId ?? "",
    hasRunning && tab === "data"
      ? model?.reference_data?.download_url
      : undefined,
    model?.reference_data
      ? `${effectiveVersionId}:reference:${model.reference_data.checksum}`
      : undefined,
    model?.reference_data?.size_bytes ?? null,
  );
  const attributes = useRunningAttributes(
    modelId,
    effectiveVersionId,
    isPreview,
  );

  const preview = usePreview(isPreview ? modelId : undefined);
  const previewSourceAsset = preview.data?.assets.find(
    (a) => a.kind === "source_code",
  );
  const previewRefAsset = preview.data?.assets.find(
    (a) => a.kind === "reference_data",
  );
  const previewSource = useSnapshotText(
    modelId ?? "",
    isPreview && tab === "code" ? previewSourceAsset?.download_url : undefined,
    isPreview && previewSourceAsset
      ? `preview-source-${modelId}-${preview.data?.revision}`
      : undefined,
  );
  const previewReference = useSnapshotText(
    modelId ?? "",
    isPreview && tab === "data" ? previewRefAsset?.download_url : undefined,
    isPreview && previewRefAsset
      ? `preview-ref-${modelId}-${preview.data?.revision}`
      : undefined,
    previewRefAsset?.size_bytes ?? null,
  );
  return {
    project,
    model,
    hasRunning,
    isPreview,
    effectiveVersionId,
    source,
    reference,
    attributes,
    preview,
    previewSourceAsset,
    previewRefAsset,
    previewSource,
    previewReference,
  };
}

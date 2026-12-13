import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import type { ModelAttributesResponse } from "@/shared/types/modelAttributes";
export const getRunningSource = async (
  id: string,
  versionId?: string,
): Promise<string> => {
  const query = versionId ? `?version_id=${encodeURIComponent(versionId)}` : "";
  return (
    await apiClient.get<{ content: string }>(
      controlPlaneURL(`/projects/${id}/running/source/${query}`),
    )
  ).data.content;
};
export const getPreviewAttributes = async (
  modelId: string,
): Promise<ModelAttributesResponse> =>
  (
    await apiClient.get<ModelAttributesResponse>(
      controlPlaneURL(`/projects/${modelId}/preview/attributes/`),
    )
  ).data;

export const getRunningAttributes = async (
  modelId: string,
  versionId?: string,
): Promise<ModelAttributesResponse> => {
  const query = versionId ? `?version_id=${encodeURIComponent(versionId)}` : "";
  return (
    await apiClient.get<ModelAttributesResponse>(
      controlPlaneURL(`/projects/${modelId}/running/attributes/${query}`),
    )
  ).data;
};

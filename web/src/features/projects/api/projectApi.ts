import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import { fetchAllPages } from "@/shared/api/pagination";
import type { MessageResponse } from "@/shared/types";
import type {
  ModelProject,
  ModelProjectFormValues,
  ModelProjectListResponse,
} from "@/features/projects/types";

const toModelProject = (project: ModelProject): ModelProject => {
  const endpoint = project.active_endpoint;
  const endpointStatus =
    endpoint?.deployment_status === "deploying" ||
    endpoint?.deployment_status === "pending"
      ? "deploying"
      : endpoint?.deployment_status === "stopped"
        ? "stopped"
        : endpoint?.deployment_status === "failed"
          ? "deploy_failed"
          : endpoint?.deployment_status === "succeeded"
            ? endpoint.health_status
            : endpoint
              ? "unknown"
              : "not_deployed";
  return {
    ...project,
    version: endpoint?.version_number,
    endpoint_url: endpoint?.url ?? "",
    health_url: endpoint?.health_url ?? "",
    endpoint_status: endpointStatus,
    deployment_id: endpoint?.deployment_id,
    endpoint_last_checked_at: endpoint?.last_checked_at ?? null,
  };
};

export const listModelProjects =
  async (): Promise<ModelProjectListResponse> => {
    const data = await fetchAllPages<ModelProject>(
      controlPlaneURL("/projects/"),
    );
    return {
      models: data.map(toModelProject),
    };
  };

export const getModelProject = async (modelId: string): Promise<ModelProject> =>
  toModelProject(
    (
      await apiClient.get<ModelProject>(
        controlPlaneURL(`/projects/${modelId}/`),
      )
    ).data,
  );
export const updateModelProject = async (
  modelId: string,
  payload: ModelProjectFormValues,
): Promise<ModelProject> =>
  (
    await apiClient.put<ModelProject>(
      controlPlaneURL(`/projects/${modelId}/`),
      {
        name: payload.name,
        description: payload.description,
        access_mode: payload.access_mode,
      },
    )
  ).data;

export const patchModelProject = async (
  modelId: string,
  payload: Partial<ModelProjectFormValues>,
): Promise<ModelProject> =>
  (
    await apiClient.patch<ModelProject>(
      controlPlaneURL(`/projects/${modelId}/`),
      payload,
    )
  ).data;

export const deleteModelProject = async (
  modelId: string,
  force = false,
): Promise<MessageResponse> =>
  (
    await apiClient.delete<MessageResponse>(
      controlPlaneURL(`/projects/${modelId}/${force ? "?force=true" : ""}`),
    )
  ).data;

import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import { fetchAllPages } from "@/shared/api/pagination";
import type { Deployment } from "@/features/deployments/types";
export const deployBuild = async (
  id: string,
  displayName?: string,
): Promise<Deployment> =>
  (
    await apiClient.post<Deployment>(controlPlaneURL("/deployments/"), {
      build: id,
      ...(displayName?.trim() ? { display_name: displayName.trim() } : {}),
    })
  ).data;
export const renameDeployment = async (
  id: string,
  displayName: string | null,
): Promise<Deployment> =>
  (
    await apiClient.patch<Deployment>(
      controlPlaneURL(`/deployments/${id}/metadata/`),
      { display_name: displayName },
    )
  ).data;
export const listDeployments = (): Promise<Deployment[]> =>
  fetchAllPages<Deployment>(controlPlaneURL("/deployments/"));

export const getDeployment = async (id: string) =>
  (await apiClient.get<Deployment>(controlPlaneURL(`/deployments/${id}/`)))
    .data;

export const stopDeployment = async (id: string) =>
  (await apiClient.post<Deployment>(controlPlaneURL(`/deployments/${id}/stop/`)))
    .data;

export const deleteDeployment = async (id: string): Promise<void> => {
  await apiClient.delete(controlPlaneURL(`/deployments/${id}/`));
};

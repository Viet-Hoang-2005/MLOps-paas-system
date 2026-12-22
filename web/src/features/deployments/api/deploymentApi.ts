import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import { fetchAllPages } from "@/shared/api/pagination";
import type { Deployment } from "@/features/deployments/types";
export const deployBuild = async (id: string): Promise<Deployment> =>
  (
    await apiClient.post<Deployment>(controlPlaneURL("/deployments/"), {
      build: id,
    })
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

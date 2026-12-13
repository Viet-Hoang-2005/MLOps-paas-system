import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import type { Build } from "@/features/deployments/types";
export const getBuild = async (id: string): Promise<Build> =>
  (await apiClient.get<Build>(controlPlaneURL(`/builds/${id}/`))).data;
export const cancelBuildById = async (id: string): Promise<Build> =>
  (await apiClient.post<Build>(controlPlaneURL(`/builds/${id}/cancel/`))).data;
export const rebuildById = async (id: string): Promise<Build> =>
  (await apiClient.post<Build>(controlPlaneURL(`/builds/${id}/rebuild/`))).data;
export const deleteBuildById = async (id: string): Promise<Build> =>
  (await apiClient.delete<Build>(controlPlaneURL(`/builds/${id}/`))).data;
export const listProjectBuilds = async (id: string): Promise<Build[]> =>
  (await apiClient.get<Build[]>(controlPlaneURL(`/projects/${id}/builds/`)))
    .data;
export async function buildPreview(
  projectId: string,
  revision: number,
): Promise<Build> {
  return (
    await apiClient.post<Build>(
      controlPlaneURL(`/projects/${projectId}/builds/`),
      { revision },
    )
  ).data;
}
export async function buildTraining(
  jobId: string,
  outputRevision: number,
): Promise<Build> {
  return (
    await apiClient.post<Build>(
      controlPlaneURL(`/training-jobs/${jobId}/build/`),
      { output_revision: outputRevision },
    )
  ).data;
}
export const registerBuild = async (buildId: string) =>
  (await apiClient.post<Build>(controlPlaneURL(`/builds/${buildId}/register/`)))
    .data;

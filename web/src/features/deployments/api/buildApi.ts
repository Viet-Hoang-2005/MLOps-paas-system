import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import type { Build } from "@/features/deployments/types";
export const getBuild = async (id: string): Promise<Build> =>
  (await apiClient.get<Build>(controlPlaneURL(`/builds/${id}/`))).data;
export const renameBuild = async (
  id: string,
  displayName: string | null,
): Promise<Build> =>
  (
    await apiClient.patch<Build>(controlPlaneURL(`/builds/${id}/metadata/`), {
      display_name: displayName,
    })
  ).data;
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
  displayName?: string,
): Promise<Build> {
  return (
    await apiClient.post<Build>(
      controlPlaneURL(`/projects/${projectId}/builds/`),
      {
        revision,
        ...(displayName?.trim() ? { display_name: displayName.trim() } : {}),
      },
    )
  ).data;
}
export async function buildTraining(
  jobId: string,
  outputRevision: number,
  displayName?: string,
): Promise<Build> {
  return (
    await apiClient.post<Build>(
      controlPlaneURL(`/training-jobs/${jobId}/build/`),
      {
        output_revision: outputRevision,
        ...(displayName?.trim() ? { display_name: displayName.trim() } : {}),
      },
    )
  ).data;
}
export const registerBuild = async (buildId: string) =>
  (await apiClient.post<Build>(controlPlaneURL(`/builds/${buildId}/register/`)))
    .data;

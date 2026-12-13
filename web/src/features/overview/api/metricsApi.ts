import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";

import type { RuntimeMetricsResponse } from "@/features/overview/types";

export async function getRuntimeMetrics(
  projectId: string,
  window: string,
  signal?: AbortSignal,
) {
  return (
    await apiClient.get<RuntimeMetricsResponse>(
      controlPlaneURL(`/projects/${projectId}/runtime-metrics/`),
      { params: { window }, signal },
    )
  ).data;
}

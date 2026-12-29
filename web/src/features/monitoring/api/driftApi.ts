import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import { fetchAllPages } from "@/shared/api/pagination";
import { readCsvPreview } from "@/shared/api/csvPreview";
import { stageCsvUpload } from "@/shared/api/s3Upload";
import type {
  DriftMonitoringJob,
  DriftMonitoringResult,
  DriftMonitorInput,
  DriftReportData,
  ProductionDataRecord,
} from "@/features/monitoring/types";

export const listProductionData = async (
  projectId: string,
  limit?: number,
  versionId?: string,
): Promise<ProductionDataRecord[]> =>
  (
    await apiClient.get<ProductionDataRecord[]>(
      controlPlaneURL(`/projects/${projectId}/production-data/`),
      { params: { limit: limit ?? 100, version_id: versionId } },
    )
  ).data;

export const getProductionDataCount = async (
  projectId: string,
  versionId?: string,
): Promise<number> => {
  try {
    const { data } = await apiClient.get<{ count: number }>(
      controlPlaneURL(`/projects/${projectId}/production-data/`),
      { params: { count: true, version_id: versionId } },
    );
    return data.count;
  } catch {
    const records = await listProductionData(projectId, 100, versionId);
    return records.length;
  }
};

export const monitorReferenceDownloadPath = (monitorId: string) =>
  `/drift-monitors/${monitorId}/reference-data/download/`;

export const getMonitorReferenceText = async (
  id: string,
  signal?: AbortSignal,
): Promise<string> => {
  const { data } = await apiClient.get<{ url: string }>(
    controlPlaneURL(`/drift-monitors/${id}/reference-data/read-url/`),
    { signal },
  );
  return readCsvPreview(data.url, undefined, signal);
};

export const listDriftMonitoringJobs = (projectId: string) =>
  fetchAllPages<DriftMonitoringJob>(
    controlPlaneURL(`/drift-monitors/?project_id=${encodeURIComponent(projectId)}`),
  );

export const createDriftMonitoringJob = async (
  payload: DriftMonitorInput,
): Promise<DriftMonitoringJob> => {
  const data = new FormData();
  data.append("version", payload.version_id);
  data.append("name", "default");
  data.append("trigger_threshold", String(payload.trigger_threshold));
  if (payload.display_name && payload.display_name.trim()) {
    data.append("display_name", payload.display_name.trim());
  }
  if (payload.reference_file)
    data.append("csv_upload_token", await stageCsvUpload("drift-monitor", payload.version_id, payload.reference_file));
  return (
    await apiClient.post<DriftMonitoringJob>(
      controlPlaneURL("/drift-monitors/"),
      data,
      { headers: { "Content-Type": "multipart/form-data" } },
    )
  ).data;
};

export const updateDriftMonitoringJob = async (
  payload: DriftMonitorInput & { id: string },
): Promise<DriftMonitoringJob> => {
  const body: Record<string, unknown> = {
    trigger_threshold: payload.trigger_threshold,
  };
  if (payload.display_name !== undefined) {
    body.display_name = payload.display_name;
  }
  return (
    await apiClient.patch<DriftMonitoringJob>(
      controlPlaneURL(`/drift-monitors/${payload.id}/`),
      body,
    )
  ).data;
};

export const renameDriftMonitor = async (
  id: string,
  displayName: string | null,
): Promise<DriftMonitoringJob> =>
  (
    await apiClient.patch<DriftMonitoringJob>(
      controlPlaneURL(`/drift-monitors/${id}/`),
      { display_name: displayName },
    )
  ).data;

export const renameDriftRun = async (
  runId: string,
  displayName: string | null,
): Promise<DriftMonitoringResult> =>
  (
    await apiClient.patch<DriftMonitoringResult>(
      controlPlaneURL(`/drift-runs/${runId}/metadata/`),
      { display_name: displayName },
    )
  ).data;

export const getDriftMonitor = async (
  id: string,
): Promise<DriftMonitoringJob> =>
  (
    await apiClient.get<DriftMonitoringJob>(
      controlPlaneURL(`/drift-monitors/${id}/`),
    )
  ).data;

export const deleteDriftMonitoringJob = async (id: string): Promise<void> => {
  await apiClient.delete(controlPlaneURL(`/drift-monitors/${id}/`));
};

export const deleteDriftMonitoringRun = async (
  runId: string,
): Promise<void> => {
  await apiClient.delete(controlPlaneURL(`/drift-runs/${runId}/`));
};

export const cancelDriftMonitoringRun = async (
  runId: string,
): Promise<DriftMonitoringResult> =>
  (
    await apiClient.post<DriftMonitoringResult>(
      controlPlaneURL(`/drift-runs/${runId}/cancel/`),
    )
  ).data;

export const cancelDriftMonitoringJob = async (
  monitorId: string,
): Promise<DriftMonitoringResult> =>
  (
    await apiClient.post<DriftMonitoringResult>(
      controlPlaneURL(`/drift-monitors/${monitorId}/cancel/`),
    )
  ).data;

export const runDriftMonitoringJob = async (
  id: string,
): Promise<DriftMonitoringResult> =>
  (
    await apiClient.post<DriftMonitoringResult>(
      controlPlaneURL(`/drift-monitors/${id}/runs/`),
      undefined,
      { headers: { "Idempotency-Key": crypto.randomUUID() } },
    )
  ).data;

export const getDriftReportDownloadUrl = async (
  runId: string,
): Promise<string> =>
  (
    await apiClient.get<{ url: string }>(
      controlPlaneURL(`/drift-runs/${runId}/report-url/`),
    )
  ).data.url;

export const getDriftReportData = async (
  runId: string,
): Promise<DriftReportData> =>
  (
    await apiClient.get<DriftReportData>(
      controlPlaneURL(`/drift-runs/${runId}/report-data/`),
    )
  ).data;

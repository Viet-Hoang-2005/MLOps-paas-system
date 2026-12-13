import type { WorkspaceEntry } from "@/features/training/workspaceTypes";
import { isAxiosError } from "axios";
import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import { fetchAllPages } from "@/shared/api/pagination";
import type {
  TrainingJob,
  TrainingJobDeletionRequest,
  TrainingJobEventsResponse,
  TrainingJobListResponse,
  TrainingJobLogsResponse,
  TrainingJobMetricsResponse,
  TrainingJobStatus,
  TrainingRuntimeCapabilities,
  TrainingUsageResponse,
} from "@/features/training/types";

export const listTrainingJobs = async (): Promise<TrainingJobListResponse> => {
  const data = await fetchAllPages<TrainingJob>(
    controlPlaneURL("/training-jobs/"),
  );
  return { training_jobs: data };
};

export const getTrainingUsage = async (): Promise<TrainingUsageResponse> => {
  return (
    await apiClient.get<TrainingUsageResponse>(
      controlPlaneURL("/training-jobs/usage/"),
    )
  ).data;
};

export const getTrainingJob = async (jobId: string): Promise<TrainingJob> =>
  (
    await apiClient.get<TrainingJob>(
      controlPlaneURL(`/training-jobs/${jobId}/`),
    )
  ).data;

export const refreshTrainingJobStatus = getTrainingJob;

export const getTrainingRuntimeCapabilities = async (
  refresh = false,
): Promise<TrainingRuntimeCapabilities> =>
  (
    await apiClient.get<TrainingRuntimeCapabilities>(
      controlPlaneURL("/training-jobs/runtime-capabilities/"),
      { params: refresh ? { refresh: "1" } : undefined },
    )
  ).data;

export const getTrainingJobLogs = async (
  jobId: string,
  offset = 0,
): Promise<TrainingJobLogsResponse> => {
  const { data } = await apiClient.get<{
    training_job_id: string;
    logs: string[];
    next_offset: number;
    status: TrainingJobStatus;
    error_message: string;
  }>(controlPlaneURL(`/training-jobs/${jobId}/logs/`), { params: { offset } });
  return {
    job_id: data.training_job_id,
    training_job_id: data.training_job_id,
    status: data.status,
    logs: data.logs,
    text: data.logs.join("\n"),
    next_offset: data.next_offset,
    error_message: data.error_message,
  };
};

export const getTrainingJobMetrics = async (
  jobId: string,
): Promise<TrainingJobMetricsResponse> => {
  return (
    await apiClient.get<TrainingJobMetricsResponse>(
      controlPlaneURL(`/training-jobs/${jobId}/runtime-metrics/`),
    )
  ).data;
};

export const getTrainingJobEvents = async (
  jobId: string,
): Promise<TrainingJobEventsResponse> => ({
  events: (
    await apiClient.get<TrainingJobEventsResponse["events"]>(
      controlPlaneURL(`/training-jobs/${jobId}/events/`),
    )
  ).data,
});

export const cancelTrainingJob = async (
  jobId: string,
): Promise<TrainingJob> => {
  const { data } = await apiClient.post<
    TrainingJob | { training_job: TrainingJob }
  >(controlPlaneURL(`/training-jobs/${jobId}/cancel/`));
  return "training_job" in data ? data.training_job : data;
};

export const deleteTrainingJob = async (
  jobId: string,
): Promise<TrainingJobDeletionRequest> =>
  (
    await apiClient.delete<TrainingJobDeletionRequest>(
      controlPlaneURL(`/training-jobs/${jobId}/`),
    )
  ).data;

export const getTrainingJobExperimentMetrics = async (
  jobId: string,
): Promise<
  import("@/features/training/types").TrainingJobExperimentMetricsResponse
> =>
  (
    await apiClient.get<
      import("@/features/training/types").TrainingJobExperimentMetricsResponse
    >(controlPlaneURL(`/training-jobs/${jobId}/experiment-metrics/`))
  ).data;

export const compareTrainingRuns = async (
  jobIds: string[],
): Promise<import("@/features/training/types").TrainingRunsCompareResponse> =>
  (
    await apiClient.get<
      import("@/features/training/types").TrainingRunsCompareResponse
    >(controlPlaneURL(`/training-jobs/compare/?job_ids=${jobIds.join(",")}`))
  ).data;

export const isTrainingRevisionConflict = (error: unknown): boolean =>
  isAxiosError(error) && error.response?.status === 409;

export const getRunInput = async (id: string) =>
  (
    await apiClient.get<{ entries: WorkspaceEntry[]; entry_point: string }>(
      controlPlaneURL(`/training-jobs/${id}/input/`),
    )
  ).data;
export const getRunFile = async (id: string, path: string) =>
  (
    await apiClient.get<{ content: string }>(
      controlPlaneURL(`/training-jobs/${id}/input/`),
      { params: { path } },
    )
  ).data.content;

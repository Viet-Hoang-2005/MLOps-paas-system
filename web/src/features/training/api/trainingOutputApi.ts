import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import { stageCsvUpload } from "@/shared/api/s3Upload";
import type {
  ReferenceDataPreview,
  TrainingJob,
  TrainingJobModelOutputSummary,
} from "@/features/training/types";
export const deleteTrainingOutputs = async (
  jobId: string,
): Promise<TrainingJob> =>
  (
    await apiClient.delete<TrainingJob>(
      controlPlaneURL(`/training-jobs/${jobId}/outputs/`),
    )
  ).data;
export const getModelOutputSummary = async (
  jobId: string,
): Promise<TrainingJobModelOutputSummary> =>
  (
    await apiClient.get<TrainingJobModelOutputSummary>(
      controlPlaneURL(`/training-jobs/${jobId}/model-output/`),
    )
  ).data;

export const patchModelOutput = async (
  jobId: string,
  payload: {
    output_revision: number;
    source_code_file?: File | null;
    reference_data_file?: File | null;
    build_requirements_text?: string;
    remove_assets?: string[];
  },
): Promise<TrainingJobModelOutputSummary> => {
  const formData = new FormData();
  formData.append("output_revision", String(payload.output_revision));
  if (payload.build_requirements_text !== undefined)
    formData.append("build_requirements_text", payload.build_requirements_text);
  if (payload.source_code_file) {
    formData.append("source_code_file", payload.source_code_file);
  }
  if (payload.reference_data_file) {
    formData.append(
      "csv_upload_token",
      await stageCsvUpload(
        "training-output",
        jobId,
        payload.reference_data_file,
        payload.output_revision,
      ),
    );
  }
  if (payload.remove_assets && payload.remove_assets.length > 0) {
    formData.append("remove_assets", JSON.stringify(payload.remove_assets));
  }
  return (
    await apiClient.patch<TrainingJobModelOutputSummary>(
      controlPlaneURL(`/training-jobs/${jobId}/model-output/`),
      formData,
      { headers: { "Content-Type": "multipart/form-data" } },
    )
  ).data;
};

export const getJobReferencePreview = async (
  jobId: string,
): Promise<ReferenceDataPreview> =>
  (
    await apiClient.get<ReferenceDataPreview>(
      controlPlaneURL(`/training-jobs/${jobId}/reference-data/preview/`),
    )
  ).data;
export const downloadRunOutput = async (id: string, outputId: string) =>
  (
    await apiClient.get<{ download_url: string }>(
      controlPlaneURL(`/training-jobs/${id}/outputs/${outputId}/download/`),
    )
  ).data.download_url;

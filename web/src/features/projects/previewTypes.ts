import type { ModelAccessMode } from "./types";
import type { ModelFlavor, ModelArtifactFormat } from "@/shared/types/model";
export interface ProjectMetadataForm {
  name: string;
  description: string;
  access_mode: ModelAccessMode;
  source_code_file: File | null;
  reference_data_file: File | null;
}

export interface CodeDataForm {
  source_code_file: File | null;
  reference_data_file: File | null;
}

export interface BuildInputForm {
  source_artifact: File | null;
  artifact_format: ModelArtifactFormat;
  label_mapping_file?: File | null;
  transformer_file?: File | null;
  calibration_file?: File | null;
  metrics_file?: File | null;
  params_file?: File | null;
  model_insights_file?: File | null;
  feature_importance_file?: File | null;
  input_schema_file?: File | null;
  flavor: ModelFlavor;
  requirements_text: string;
  requirements_file?: File | null;
}

export type ModelBuildFormValues = ProjectMetadataForm &
  CodeDataForm &
  BuildInputForm;

export type ModelBuildInputAssetKind =
  | "source_artifact"
  | "source_code"
  | "reference_data"
  | "training_output"
  | "label_mapping"
  | "transformer"
  | "calibration"
  | "metrics"
  | "params"
  | "model_insights"
  | "feature_importance"
  | "input_schema";
export interface PreviewAsset {
  kind: string;
  name: string;
  download_url: string;
  size_bytes?: number;
}

export interface ModelPreview {
  revision: number;
  flavor: ModelFlavor | "";
  artifact_format: ModelArtifactFormat;
  requirements_text: string;
  assets: PreviewAsset[];
}

export interface PresignedUploadItem {
  kind: string;
  filename: string;
  s3_uri: string;
  upload_url: string;
  content_type: string;
}

export interface PresignedUploadResponse {
  project_id: string;
  files: PresignedUploadItem[];
}

export interface UploadedAssetReference {
  kind: string;
  name: string;
  s3_uri: string;
}
export type PreviewSingleAssetKind =
  | "source_code"
  | "reference_data"
  | "calibration"
  | "label_mapping"
  | "input_schema"
  | "metrics"
  | "params"
  | "model_insights"
  | "feature_importance";

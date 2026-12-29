import type { ResourceId } from "@/shared/types";
import type {
  ModelFlavor,
  DeploymentStatus,
  BuildRegistrationStatus,
} from "@/shared/types/model";
export type ModelAccessMode = "private" | "public";
export type ApiHealthStatus = "unknown" | "healthy" | "unhealthy";
export type ModelEndpointStatus =
  | "not_deployed"
  | "deploying"
  | "healthy"
  | "unhealthy"
  | "unknown"
  | "deploy_failed"
  | "stopped";
export type ModelLifecycleStatus = "preview" | "registered" | "running";
export type ModelDeletionState =
  "active" | "deleting" | "deleted" | "delete_failed";

export interface ActiveModelEndpoint {
  id: ResourceId;
  deployment_id: ResourceId;
  deployment_display_name?: string;
  version_id: ResourceId;
  version_number: string;
  url: string;
  health_url: string;
  health_status: ApiHealthStatus;
  deployment_status: DeploymentStatus;
  registration_status: BuildRegistrationStatus;
  last_checked_at: string | null;
}

export interface ModelProject {
  preview_revision: number;
  preview_changed: boolean;
  id: ResourceId;
  name: string;
  description: string;
  access_mode: ModelAccessMode;
  is_active: boolean;
  deletion_state?: ModelDeletionState;
  deletion_error?: string;
  deleted_at?: string | null;
  version?: string;
  endpoint_url?: string;
  active_endpoint?: ActiveModelEndpoint | null;
  health_url?: string;
  endpoint_status?: ModelEndpointStatus;
  endpoint_last_checked_at?: string | null;
  flavor?: ModelFlavor | "";
  lifecycle_status?: ModelLifecycleStatus;
  latest_version_id?: ResourceId | null;
  latest_version_number?: string | null;
  running_version_number?: string | null;
  deployment_id?: ResourceId;
  source_code?: ProjectAssetSummary | null;
  reference_data?: ProjectAssetSummary | null;
  created_at: string;
  updated_at: string;
}

export interface ModelProjectListResponse {
  models: ModelProject[];
}
export interface ModelProjectFormValues {
  name: string;
  description: string;
  access_mode: ModelAccessMode;
  source_code_file?: File | null;
  reference_data_file?: File | null;
}

export interface ProjectAssetSummary {
  name: string;
  download_url: string;
  checksum: string;
  size_bytes: number;
  content_type: string;
}

import type { ResourceId } from "@/shared/types";
import type {
  ModelFlavor,
  ModelArtifactFormat,
  BuildStatus,
  BuildRegistrationStatus,
  DeploymentStatus,
} from "@/shared/types/model";
import type { ModelBuildInputAssetKind } from "@/features/projects/previewTypes";
export interface Build {
  display_name?: string;
  is_default_name?: boolean;
  source_job_id?: ResourceId | null;
  source_job_display_name?: string | null;
  created_at: string;
  preview_revision: number | null;
  registration_status: BuildRegistrationStatus;
  registration_error: string;
  deletion_state: "active" | "deleting" | "delete_failed";
  deletion_error: string;
  id: ResourceId;
  project_id: ResourceId;
  version_id: ResourceId | null;
  version_number: string | null;
  flavor: ModelFlavor;
  artifact_format: ModelArtifactFormat;
  requirements_snapshot: string;
  backend: "docker" | "argo";
  status: BuildStatus;
  image_uri: string;
  image_digest: string;
  package_uri: string;
  input_assets: BuildInputAssetSummary[];
  logs: string;
  error_message: string;
}

export interface Deployment {
  display_name?: string;
  is_default_name?: boolean;
  build_display_name?: string | null;
  deployed_at?: string | null;
  stopped_at?: string | null;
  id: ResourceId;
  version_id: ResourceId;
  build_id: ResourceId;
  backend: "docker" | "argo";
  status: DeploymentStatus;
  error_message: string;
}

export interface BuildInputAssetSummary {
  id: ResourceId;
  kind: ModelBuildInputAssetKind;
  name: string;
  checksum: string;
  size_bytes: number;
  content_type: string;
  purged_at: string | null;
}

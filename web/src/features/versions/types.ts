import type { ResourceId } from "@/shared/types";
import type { ModelFlavor } from "@/shared/types/model";
import type { ModelInsightsSummary } from "@/shared/types/modelAttributes";
export type RegistryStage =
  "none" | "candidate" | "staging" | "production" | "archived";
export type RegistryDeployabilityStatus =
  "unknown" | "deployable" | "track_only" | "invalid";

export interface VersionArtifact {
  id: string;
  kind: string;
  name: string;
  uri: string;
  checksum: string;
  size_bytes: number;
  content_type: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface VersionCtLineage {
  run_id: ResourceId;
  run_display_name: string;
  parent_version_id: ResourceId;
  parent_version: string;
  run_state: string;
  gate_status: "pending" | "running" | "pass" | "fail" | "hold" | "error" | null;
  gate_metric_name: string | null;
  gate_candidate_value: number | null;
  gate_champion_value: number | null;
  gate_reason: string;
}

export interface ModelVersion {
  id: ResourceId;
  project_id: ResourceId;
  version: string;
  source_job_id: ResourceId | null;
  source_job_display_name?: string | null;
  build_id?: ResourceId | null;
  build_display_name?: string | null;
  requirements_snapshot: string;
  flavor: ModelFlavor | "";
  stage: RegistryStage;
  deployability: RegistryDeployabilityStatus;
  deployability_reason: string;
  deletion_requested?: boolean;
  metrics_summary: Record<string, unknown>;
  params_summary: Record<string, unknown>;
  insights_summary: ModelInsightsSummary;
  supplemental_summaries?: Record<
    string,
    {
      value: unknown;
      uploaded_by: string | null;
      uploaded_at: string | null;
    }
  >;
  ct_lineage?: VersionCtLineage | null;
  artifacts: VersionArtifact[];
  metrics: VersionMetric[];
  events: VersionEvent[];
  registered_at: string;
}

export interface VersionMetric {
  id: string;
  name: string;
  value: number;
  step: number | null;
  timestamp: string | null;
  metadata: Record<string, unknown>;
}

export interface VersionEvent {
  id: string;
  event_type: string;
  from_state: string;
  to_state: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

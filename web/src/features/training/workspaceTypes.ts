import type { InputFileKind, TrainingJob } from "./types";
export interface WorkspaceEntry {
  id: string;
  path: string;
  kind: InputFileKind | "folder";
  size_bytes: number;
  download_url?: string;
}
export interface TrainingWorkspace extends Pick<
  TrainingJob,
  | "id"
  | "entry_point"
  | "model_flavor"
  | "vcpu"
  | "memory_mb"
  | "max_runtime_seconds"
  | "accelerator_type"
  | "accelerator_count"
  | "accelerator_model"
  | "local_gpu_id"
  | "created_at"
  | "updated_at"
  | "deletion_requested_at"
  | "deletion_error"
> {
  status: "ready" | "preparing" | "running" | "deleting" | "delete_failed";
  display_name?: string;
  is_default_name?: boolean;
  job_count: number;
  active_job_id: string | null;
  outputs_purged_at?: string | null;
  id: string;
  revision: number;
  entry_point: string;
  entries: WorkspaceEntry[];
  environment: Record<string, string>;
  secrets: { name: string; updated_at: string }[];
  secrets_available: boolean;
}

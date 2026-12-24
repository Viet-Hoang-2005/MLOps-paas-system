export interface AdminPlan {
  id: number;
  name: string;
  replay_enabled: boolean;
  live_ct_enabled: boolean;
  candidate_enabled: boolean;
  max_windows: number | null;
  max_predictions: number | null;
  max_candidate_vcpu_seconds: number | null;
  max_matrix_cells: number | null;
  assigned_accounts: number;
}

export interface AdminPlanCreatePayload {
  name: string;
  replay_enabled: boolean;
  live_ct_enabled: boolean;
  candidate_enabled: boolean;
  max_windows: number | null;
  max_predictions: number | null;
  max_candidate_vcpu_seconds: number | null;
  max_matrix_cells: number | null;
}

export type AdminPlanUpdatePayload = Omit<AdminPlanCreatePayload, "name">;

export type ManagedPermissionKey =
  | "self_service"
  | "auto_cutover"
  | "control_replay"
  | "view_benchmarks"
  | "view_resilience"
  | "run_resilience";

export const managedPermissionKeys: readonly ManagedPermissionKey[] = [
  "self_service",
  "auto_cutover",
  "control_replay",
  "view_benchmarks",
  "view_resilience",
  "run_resilience",
];

export interface AdminAccount {
  id: string;
  email: string;
  full_name: string;
  is_active: boolean;
  is_staff: boolean;
  plan_id: number | null;
  plan_name: string;
  permissions: Record<ManagedPermissionKey, boolean>;
  project_count: number;
  date_joined: string;
}

export interface PlatformRetentionPolicy {
  replay_session_retention_days: number;
  matrix_retention_days: number;
  abandoned_upload_retention_hours: number;
  audit_log_retention_days: number;
  last_cleanup_at: string | null;
  last_cleanup_summary: Record<string, number>;
  updated_at: string;
}

export interface RetentionCleanupResult {
  dry_run: boolean;
  counts: {
    replay_sessions: number;
    replay_matrices: number;
    abandoned_uploads: number;
    audit_logs: number;
  };
  cutoffs: Record<string, string>;
  policy: PlatformRetentionPolicy;
}

export interface AdminAuditLogEntry {
  id: string;
  actor_email: string;
  action: string;
  target_type: string;
  target_id: string;
  summary: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface AdminAuditLogPage {
  items: AdminAuditLogEntry[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

import { isAxiosError } from "axios";
import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import type {
  AdminAccount,
  AdminAuditLogPage,
  AdminPlan,
  AdminPlanCreatePayload,
  AdminPlanUpdatePayload,
  ManagedPermissionKey,
  PlatformRetentionPolicy,
  RetentionCleanupResult,
} from "@/features/admin/types";

const base = controlPlaneURL("/admin/");

export const isAdminDenied = (error: unknown) =>
  isAxiosError(error) && [401, 403].includes(error.response?.status ?? 0);

export const adminApi = {
  plans: async (signal?: AbortSignal) =>
    (await apiClient.get<AdminPlan[]>(`${base}plans/`, { signal })).data,
  createPlan: async (payload: AdminPlanCreatePayload) =>
    (await apiClient.post<AdminPlan>(`${base}plans/`, payload)).data,
  updatePlan: async (planId: number, payload: AdminPlanUpdatePayload) =>
    (await apiClient.patch<AdminPlan>(`${base}plans/${planId}/`, payload)).data,
  accounts: async (query: string, signal?: AbortSignal) =>
    (
      await apiClient.get<AdminAccount[]>(`${base}accounts/`, {
        signal,
        params: query ? { q: query } : undefined,
      })
    ).data,
  assignPlan: async (accountId: string, planId: number | null) =>
    (
      await apiClient.patch<AdminAccount>(
        `${base}accounts/${encodeURIComponent(accountId)}/plan/`,
        { plan_id: planId },
      )
    ).data,
  updatePermissions: async (
    accountId: string,
    permissions: Partial<Record<ManagedPermissionKey, boolean>>,
  ) =>
    (
      await apiClient.patch<AdminAccount>(
        `${base}accounts/${encodeURIComponent(accountId)}/permissions/`,
        permissions,
      )
    ).data,
  retention: async (signal?: AbortSignal) =>
    (await apiClient.get<PlatformRetentionPolicy>(`${base}retention/`, { signal }))
      .data,
  updateRetention: async (
    payload: Partial<
      Pick<
        PlatformRetentionPolicy,
        | "replay_session_retention_days"
        | "matrix_retention_days"
        | "abandoned_upload_retention_hours"
        | "audit_log_retention_days"
      >
    >,
  ) =>
    (await apiClient.patch<PlatformRetentionPolicy>(`${base}retention/`, payload))
      .data,
  runRetentionCleanup: async (dryRun: boolean) =>
    (
      await apiClient.post<RetentionCleanupResult>(`${base}retention/cleanup/`, {
        dry_run: dryRun,
      })
    ).data,
  auditLogs: async (
    params: { action?: string; targetType?: string; page?: number },
    signal?: AbortSignal,
  ) =>
    (
      await apiClient.get<AdminAuditLogPage>(`${base}audit-logs/`, {
        signal,
        params: {
          ...(params.action ? { action: params.action } : {}),
          ...(params.targetType ? { target_type: params.targetType } : {}),
          page: params.page ?? 1,
        },
      })
    ).data,
};

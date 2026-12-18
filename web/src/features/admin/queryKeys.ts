const all = ["admin"] as const;

export const adminQueryKeys = {
  all,
  plans: () => [...all, "plans"] as const,
  accounts: (query: string) => [...all, "accounts", query] as const,
  retention: () => [...all, "retention"] as const,
  auditLogs: (filters: { action: string; targetType: string; page: number }) =>
    [...all, "audit-logs", filters.action, filters.targetType, filters.page] as const,
};

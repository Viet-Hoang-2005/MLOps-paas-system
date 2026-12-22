export const routes = {
  login: "/login",
  dashboard: "/dashboard",
  projects: "/dashboard/projects",
  newProject: "/dashboard/projects/new",
  overview: "/dashboard/overview",
  deployment: "/dashboard/deployment",
  monitoring: "/dashboard/monitoring",
  newMonitoring: (projectId?: string) =>
    projectId
      ? `/dashboard/monitoring/new?${new URLSearchParams({ projectId })}`
      : "/dashboard/monitoring/new",
  editMonitoring: (monitorId: string) =>
    `/dashboard/monitoring/${encodeURIComponent(monitorId)}/edit`,
  training: "/dashboard/training",
  trainingWorkspace: (workspaceId: string) =>
    `/dashboard/training/workspaces/${encodeURIComponent(workspaceId)}`,
  trainingJob: (workspaceId: string, jobId: string) =>
    `/dashboard/training/workspaces/${encodeURIComponent(workspaceId)}/job/${encodeURIComponent(jobId)}`,
  trainingJobProject: (workspaceId: string, jobId: string) =>
    `/dashboard/training/workspaces/${encodeURIComponent(workspaceId)}/job/${encodeURIComponent(jobId)}/project`,
  evolution: "/dashboard/evolution",
  ct: "/dashboard/ct",
  projectOverview: (id: string) =>
    `/dashboard/projects/${encodeURIComponent(id)}/overview`,
  projectEdit: (id: string) =>
    `/dashboard/projects/${encodeURIComponent(id)}/edit`,
  projectSettings: (id: string, tab?: "general" | "preview" | "access" | "danger") =>
    tab
      ? `/dashboard/projects/${encodeURIComponent(id)}/settings?${new URLSearchParams({ tab })}`
      : `/dashboard/projects/${encodeURIComponent(id)}/settings`,
  projectDeployment: (id: string) =>
    `/dashboard/projects/${encodeURIComponent(id)}/deployment`,
  projectMonitoring: (id: string) =>
    `/dashboard/projects/${encodeURIComponent(id)}/monitoring`,
  projectMonitoringDetail: (projectId: string, monitorId: string) =>
    `/dashboard/projects/${encodeURIComponent(projectId)}/monitoring/${encodeURIComponent(monitorId)}`,
  projectMonitoringReport: (projectId: string, runId: string) =>
    `/dashboard/projects/${encodeURIComponent(projectId)}/monitoring/report/${encodeURIComponent(runId)}`,
  projectTraining: (id: string) =>
    `/dashboard/projects/${encodeURIComponent(id)}/training`,
  projectEvolution: (id: string) =>
    `/dashboard/projects/${encodeURIComponent(id)}/evolution`,
  projectCt: (id: string) =>
    `/dashboard/projects/${encodeURIComponent(id)}/ct`,
  experiments: "/dashboard/experiments",
  resilience: "/dashboard/experiments/resilience",
  resilienceRun: (id: string) =>
    `/dashboard/experiments/resilience/${encodeURIComponent(id)}`,
  replay: (id: string) =>
    `/dashboard/experiments/replays/${encodeURIComponent(id)}`,
  benchmark: (id: string) =>
    `/dashboard/experiments/benchmarks/${encodeURIComponent(id)}`,
  notifications: "/dashboard/notifications",
  profile: "/dashboard/settings/profile",
  apiKeys: "/dashboard/api-keys",
  apiKeyDetail: (keyId: string) =>
    `/dashboard/api-keys/${encodeURIComponent(keyId)}`,
  admin: "/dashboard/admin",
} as const;

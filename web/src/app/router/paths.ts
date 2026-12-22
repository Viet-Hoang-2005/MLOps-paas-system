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
  training: "/dashboard/training",
  trainingJob: (workspaceId: string, jobId: string) =>
    `/dashboard/training/workspaces/${encodeURIComponent(workspaceId)}/job/${encodeURIComponent(jobId)}`,
  evolution: "/dashboard/evolution",
  ct: "/dashboard/ct",
  projectCt: (id: string) => `/dashboard/projects/${encodeURIComponent(id)}/ct`,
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
  admin: "/dashboard/admin",
} as const;

export const routes = {
  login: "/login",
  dashboard: "/dashboard",
  projects: "/dashboard/projects",
  newProject: "/dashboard/projects/new",
  overview: "/dashboard/overview",
  deployment: "/dashboard/deployment",
  monitoring: "/dashboard/monitoring",
  training: "/dashboard/training",
  evolution: "/dashboard/evolution",
  ct: "/dashboard/ct",
  projectCt: (id: string) => `/dashboard/projects/${encodeURIComponent(id)}/ct`,
  experiments: "/dashboard/experiments",
  replay: (id: string) =>
    `/dashboard/experiments/replays/${encodeURIComponent(id)}`,
  benchmark: (id: string) =>
    `/dashboard/experiments/benchmarks/${encodeURIComponent(id)}`,
  notifications: "/dashboard/notifications",
  profile: "/dashboard/settings/profile",
  apiKeys: "/dashboard/api-keys",
} as const;

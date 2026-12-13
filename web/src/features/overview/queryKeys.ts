export const overviewQueryKeys = {
  all: ["overview"] as const,
  projectMetrics: (id: string) =>
    [...overviewQueryKeys.all, "metrics", id] as const,
  metrics: (projectId: string, deploymentId: string, window: string) =>
    [
      ...overviewQueryKeys.projectMetrics(projectId),
      deploymentId,
      window,
    ] as const,
};

const all = ["deployments"] as const;
export const deploymentQueryKeys = {
  all,
  build: (id: string) => [...all, "build", id] as const,
  deployment: (id: string) => [...all, "deployment", id] as const,
  history: (id: string) => [...all, "history", id] as const,
  // Completed training jobs offered as build sources; each carries the output_revision a build must send.
  jobs: () => [...all, "training-sources"] as const,
  deployments: () => [...all, "all"] as const,
};

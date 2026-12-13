export const trainingQueryKeys = {
  all: ["training"] as const,
  workspaces: () => [...trainingQueryKeys.all, "workspaces"] as const,
  workspaceList: (projectId?: string) =>
    [...trainingQueryKeys.workspaces(), projectId ?? "all"] as const,
  workspace: (id: string) =>
    [...trainingQueryKeys.all, "workspace", id] as const,
  capabilities: () =>
    [...trainingQueryKeys.all, "workspace-capabilities"] as const,
  workspaceJobs: (id: string) =>
    [...trainingQueryKeys.workspace(id), "jobs"] as const,
  assignmentJobs: (id: string) =>
    [...trainingQueryKeys.workspace(id), "assignment-jobs"] as const,
  workspaceJob: (workspaceId: string, jobId: string) =>
    [...trainingQueryKeys.workspace(workspaceId), "job", jobId] as const,
  input: (id: string) => [...trainingQueryKeys.job(id), "input"] as const,
  jobs: () => [...trainingQueryKeys.all, "jobs"] as const,
  job: (id: string) => [...trainingQueryKeys.jobs(), id] as const,
  modelOutput: (id: string) =>
    [...trainingQueryKeys.job(id), "model-output"] as const,
  referencePreview: (id: string) =>
    [...trainingQueryKeys.job(id), "reference-preview"] as const,
  logs: (id: string) => [...trainingQueryKeys.job(id), "logs"] as const,
  metrics: (id: string) => [...trainingQueryKeys.job(id), "metrics"] as const,
  events: (id: string) => [...trainingQueryKeys.job(id), "events"] as const,
  usage: () => [...trainingQueryKeys.all, "usage"] as const,
};

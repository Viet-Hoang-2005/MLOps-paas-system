export const versionQueryKeys = {
  all: ["versions"] as const,
  versions: (projectId: string) =>
    [...versionQueryKeys.all, "versions", projectId] as const,
  snapshot: (versionId: string) =>
    [...versionQueryKeys.all, "snapshot", versionId] as const,
  referencePreview: (versionId: string) =>
    [...versionQueryKeys.all, "reference-preview", versionId] as const,
};

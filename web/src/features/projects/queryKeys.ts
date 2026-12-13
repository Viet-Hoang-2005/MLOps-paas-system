const all = ["projects"] as const;
const attributes = (id: string) => [...all, "attributes", id] as const;

export const projectQueryKeys = {
  all,
  list: () => [...all, "list"] as const,
  detail: (id: string) => [...all, "detail", id] as const,
  preview: (id: string) => [...all, "preview", id] as const,
  attributes,
  previewAttributes: (id: string) => [...attributes(id), "preview"] as const,
  runningAttributes: (id: string, versionId: string) =>
    [...attributes(id), "running", versionId] as const,
  sources: (id: string) => [...all, "source", id] as const,
  source: (id: string, versionId: string) =>
    [...projectQueryKeys.sources(id), versionId] as const,
  assets: (id: string) => [...all, "assets", id] as const,
  asset: (id: string, snapshot: string, mode: "csv" | "text") =>
    [...projectQueryKeys.assets(id), snapshot, mode] as const,
};

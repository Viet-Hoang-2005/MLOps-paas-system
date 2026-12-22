export function deriveSampleFeatures(
  schema: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const props = schema?.properties;
  if (!props || typeof props !== "object") return { feature_1: 0 };
  const sample: Record<string, unknown> = {};
  for (const [key, rawDef] of Object.entries(
    props as Record<string, { type?: string | string[] }>,
  )) {
    const rawType = Array.isArray(rawDef?.type)
      ? rawDef.type[0]
      : rawDef?.type;
    if (rawType === "integer" || rawType === "number") sample[key] = 0;
    else if (rawType === "boolean") sample[key] = false;
    else sample[key] = "example";
  }
  return Object.keys(sample).length > 0 ? sample : { feature_1: 0 };
}

export function deriveProjectEndpointUrl(
  rawUrl: string,
  projectId?: string,
): string {
  if (!rawUrl || !projectId) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}/projects/${encodeURIComponent(projectId)}/champion/predict`;
  } catch {
    return `/projects/${encodeURIComponent(projectId)}/champion/predict`;
  }
}

export function deriveVersionEndpointUrl(
  championUrl: string,
  versionId?: string,
): string {
  if (!championUrl || !versionId) return "";
  try {
    const parsed = new URL(championUrl);
    return `${parsed.origin}/model-versions/${encodeURIComponent(versionId)}/predict`;
  } catch {
    return `/model-versions/${encodeURIComponent(versionId)}/predict`;
  }
}

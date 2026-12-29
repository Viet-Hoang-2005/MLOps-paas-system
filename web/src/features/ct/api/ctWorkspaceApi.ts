import { isAxiosError } from "axios";
import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import { uploadFileToPresignedUrl } from "@/shared/api/s3Upload";
import type {
  ConfigDiffResponse,
  ConfigRevision,
  ConfigValidateResponse,
  DatasetMappingRequest,
  DatasetRowError,
  DatasetView,
  Issue,
  LiveCtStatus,
  PolicyDocument,
  ReferenceArtifact,
  SetupReadiness,
  BaselineState,
} from "@/features/ct/workspaceTypes";

interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

export interface ConfigurationAccess {
  datasets: boolean;
  revisions: boolean;
  research: boolean;
  baseline: boolean;
  replay: boolean;
  live_ct: boolean;
  candidate: boolean;
  automatic_cutover: boolean;
  blocked_reasons?: Partial<
    Record<"replay" | "live_ct" | "candidate" | "automatic_cutover", string>
  >;
}

export interface VersionSchema {
  properties?: Record<string, { type?: string | string[] }>;
  "x-feature-order"?: string[];
  reference_artifacts?: ReferenceArtifact[];
}

export interface BaselineResult {
  atc_threshold?: number;
  reference_errors?: { rows: number; errors: number };
  sha256?: string;
}

const project = (id: string) => controlPlaneURL(`/projects/${id}`);
const datasets = (id: string) => `${project(id)}/datasets/`;
const configs = (id: string) => `${project(id)}/ct/configurations/`;
const headers = (key: string = crypto.randomUUID()) => ({
  "Idempotency-Key": key,
});

async function pages<T>(url: string, signal: AbortSignal): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null = null;
  do {
    const response: { data: Page<T> } = await apiClient.get(url, {
      signal,
      params: { cursor },
    });
    items.push(...response.data.items);
    cursor = response.data.next_cursor;
  } while (cursor);
  return items;
}

export function requestIssues(error: unknown): Issue[] {
  return isAxiosError<{ errors?: Issue[] }>(error) &&
    Array.isArray(error.response?.data?.errors)
    ? error.response.data.errors
    : [];
}

export function versionConflict(error: unknown) {
  return (
    isAxiosError<{ code?: string }>(error) &&
    error.response?.data?.code === "version_conflict"
  );
}

export function accessStatus(error: unknown) {
  return isAxiosError(error) ? error.response?.status : undefined;
}

export const ctWorkspaceApi = {
  access: async (id: string, signal: AbortSignal) =>
    (
      await apiClient.get<ConfigurationAccess>(
        `${project(id)}/ct/configuration/access/`,
        { signal },
      )
    ).data,
  setup: async (
    id: string,
    versionId: string | undefined,
    signal: AbortSignal,
  ) =>
    (
      await apiClient.get<SetupReadiness>(`${configs(id)}setup/`, {
        signal,
        params: versionId ? { version_id: versionId } : undefined,
      })
    ).data,
  datasets: (id: string, signal: AbortSignal) =>
    pages<DatasetView>(datasets(id), signal),
  versionSchema: async (id: string, version: string, signal: AbortSignal) =>
    (
      await apiClient.get<VersionSchema>(`${datasets(id)}schema/${version}/`, {
        signal,
      })
    ).data,
  rowErrors: (id: string, dataset: string, signal: AbortSignal) =>
    pages<DatasetRowError>(`${datasets(id)}${dataset}/errors/`, signal),
  upload: async (
    id: string,
    version: string,
    file: File,
    key: string,
    onProgress?: (percent: number) => void,
  ) => {
    const bytes = await file.arrayBuffer();
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    const sha256 = Array.from(new Uint8Array(hash), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
    const { data } = await apiClient.post<DatasetView>(
      `${datasets(id)}uploads/`,
      {
        file_name: file.name,
        size_bytes: file.size,
        sha256,
      },
      { headers: headers(key + "-create"), params: { version_id: version } },
    );
    if (data.state !== "uploading" || !data.upload) return data;
    await uploadFileToPresignedUrl(
      data.upload.url,
      file,
      undefined,
      onProgress,
    );
    return (
      await apiClient.post<DatasetView>(
        `${datasets(id)}${data.id}/complete/`,
        { sha256 },
        {
          headers: headers(key + "-complete"),
        },
      )
    ).data;
  },
  map: async (
    id: string,
    dataset: string,
    body: DatasetMappingRequest,
    key: string,
    labels?: string,
  ) =>
    (
      await apiClient.put<DatasetView>(
        `${datasets(id)}${dataset}/mapping/`,
        body,
        {
          headers: headers(key),
          params: { labels_id: labels },
        },
      )
    ).data,
  createArtifactSession: async (
    id: string,
    version: string,
    artifact: ReferenceArtifact,
    key: string,
  ) =>
    (
      await apiClient.post<DatasetView>(
        `${datasets(id)}uploads/`,
        {
          file_name: artifact.file_name,
          size_bytes: artifact.size_bytes,
          sha256: artifact.checksum,
        },
        { headers: headers(key + "-create"), params: { version_id: version } },
      )
    ).data,
  datasetDetail: async (id: string, dataset: string, signal?: AbortSignal) =>
    (await apiClient.get<DatasetView>(`${datasets(id)}${dataset}/`, { signal }))
      .data,
  retryDataset: async (id: string, dataset: string, expected_version: number) =>
    (
      await apiClient.post<DatasetView>(
        `${datasets(id)}${dataset}/retry/`,
        { expected_version },
        { headers: headers(`retry-${dataset}-${expected_version}`) },
      )
    ).data,
  deleteDataset: (id: string, dataset: string) =>
    apiClient.delete(`${datasets(id)}${dataset}/`, { headers: headers() }),
  renameDataset: async (
    id: string,
    dataset: string,
    displayName: string | null,
  ) =>
    (
      await apiClient.patch<DatasetView>(`${datasets(id)}${dataset}/metadata/`, {
        display_name: displayName,
      })
    ).data,
  revisions: (id: string, signal: AbortSignal) =>
    pages<ConfigRevision>(configs(id), signal),
  revision: async (id: string, revision: string) =>
    (await apiClient.get<ConfigRevision>(`${configs(id)}${revision}/`)).data,
  template: async (id: string) =>
    (
      await apiClient.get<{ document: PolicyDocument }>(
        `${configs(id)}templates/b4/`,
      )
    ).data.document,
  draft: async (
    id: string,
    document: object,
    base_revision_id: string | null,
    key: string,
  ) =>
    (
      await apiClient.post<ConfigRevision>(
        `${configs(id)}drafts/`,
        { document, base_revision_id },
        {
          headers: headers(key),
        },
      )
    ).data,
  update: async (
    id: string,
    revision: string,
    document: object,
    expected_version: number,
    key: string,
  ) =>
    (
      await apiClient.put<ConfigRevision>(
        `${configs(id)}${revision}/`,
        {
          document,
          expected_version,
        },
        { headers: headers(key) },
      )
    ).data,
  deleteRevision: (id: string, revision: string) =>
    apiClient.delete(`${configs(id)}${revision}/`),
  renameRevision: async (
    id: string,
    revision: string,
    displayName: string | null,
  ) =>
    (
      await apiClient.patch<ConfigRevision>(
        `${configs(id)}${revision}/metadata/`,
        { display_name: displayName },
      )
    ).data,
  validate: async (id: string, document: object) =>
    (
      await apiClient.post<ConfigValidateResponse>(`${configs(id)}validate/`, {
        document,
      })
    ).data,
  revisionCommand: async (
    id: string,
    row: ConfigRevision,
    command: "validate" | "publish",
  ) =>
    (
      await apiClient.post<ConfigRevision>(
        `${configs(id)}${row.id}/${command}/`,
        {
          expected_version: row.version,
        },
        { headers: headers(`${command}-${row.id}-${row.version}`) },
      )
    ).data,
  diff: async (id: string, from: string, to: string, signal: AbortSignal) =>
    (
      await apiClient.get<ConfigDiffResponse>(`${configs(id)}diff/`, {
        signal,
        params: { from, to },
      })
    ).data,
  export: async (id: string, revision: string) =>
    (await apiClient.get<PolicyDocument>(`${configs(id)}${revision}/export/`))
      .data,
  import: async (
    id: string,
    document: PolicyDocument,
    remap: object,
    key: string,
  ) =>
    (
      await apiClient.post<ConfigRevision>(
        `${configs(id)}import/`,
        { document, remap },
        {
          headers: headers(key),
        },
      )
    ).data,
  baseline: async (id: string, revision: string, signal: AbortSignal) =>
    (
      await apiClient.get<{
        id?: string | null;
        display_name?: string | null;
        is_default_name?: boolean | null;
        state: BaselineState;
        reason: string;
        result?: BaselineResult;
      }>(`${configs(id)}${revision}/baseline/`, { signal })
    ).data,
  renameBaseline: async (
    id: string,
    revision: string,
    baselineId: string,
    displayName: string | null,
  ) =>
    (
      await apiClient.patch<{
        id: string;
        display_name: string;
        is_default_name: boolean;
        state: BaselineState;
      }>(`${configs(id)}${revision}/baseline/${baselineId}/metadata/`, {
        display_name: displayName,
      })
    ).data,
  computeBaseline: (id: string, revision: string) =>
    apiClient.post(
      `${configs(id)}${revision}/baseline/`,
      {},
      { headers: headers() },
    ),
  liveStatus: async (id: string, signal: AbortSignal) =>
    (await apiClient.get<LiveCtStatus>(`${configs(id)}live/`, { signal })).data,
  activateLive: async (id: string, revision: string) =>
    (
      await apiClient.post<LiveCtStatus>(
        `${configs(id)}${revision}/activate-live/`,
        {},
        { headers: headers(`activate-live-${revision}`) },
      )
    ).data,
  deactivateLive: async (id: string) =>
    (
      await apiClient.post<LiveCtStatus>(
        `${configs(id)}live/deactivate/`,
        {},
        { headers: headers() },
      )
    ).data,
};

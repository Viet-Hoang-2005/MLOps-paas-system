import { isAxiosError } from "axios";
import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import type { Paginated } from "@/shared/types";
import type {
  BinaryLabel,
  ConfigurationInput,
  CtConfiguration,
  CtOverview,
  EvidenceDetail,
  EvidenceWindow,
  EvaluatorToken,
  FeedbackResult,
  FeedbackUploadResponse,
  LabelBudget,
  LabelingInboxResponse,
  LabelRequestDetail,
  LabelRequestRow,
  LabelRequestStatus,
  MaintenanceRun,
  MaintenanceRunDetail,
  QualityPoint,
} from "@/features/ct/types";

type Collection =
  | "evidence-windows"
  | "label-requests"
  | "maintenance-runs"
  | "quality-history";

export const isCtNotFound = (error: unknown) =>
  isAxiosError(error) && error.response?.status === 404;

export const isCtConflict = (error: unknown) =>
  isAxiosError(error) && error.response?.status === 409;

export class CtDisabledError extends Error {}

const ctURL = (
  projectId: string,
  collection: Collection | "overview" | "label-budgets" | "configuration",
  id?: string,
  action?: string,
) =>
  controlPlaneURL(
    `/projects/${encodeURIComponent(projectId)}/ct/${collection}/${id ? `${encodeURIComponent(id)}/` : ""}${action ? `${action}/` : ""}`,
  );

async function summary<T>(
  projectId: string,
  collection: "overview" | "label-budgets" | "configuration",
  episode: string | undefined,
  signal: AbortSignal,
): Promise<T> {
  try {
    return (
      await apiClient.get<T>(ctURL(projectId, collection), {
        params: { episode_key: episode },
        signal,
      })
    ).data;
  } catch (error) {
    if (isCtNotFound(error)) {
      if (!episode) throw new CtDisabledError();
      await summary(projectId, "overview", undefined, signal);
    }
    throw error;
  }
}

async function list<T>(
  projectId: string,
  collection: Collection,
  page: number,
  signal: AbortSignal,
  status?: LabelRequestStatus,
  episodeKey?: string,
) {
  try {
    const response = await apiClient.get<
      Paginated<T> & { episode_active?: boolean }
    >(ctURL(projectId, collection), {
      params: { page, status, episode_key: episodeKey },
      signal,
    });
    return response.data;
  } catch (error) {
    if (isCtNotFound(error)) {
      if (page === 1) throw new CtDisabledError();
      await list(projectId, collection, 1, signal, status, episodeKey);
    }
    throw error;
  }
}

async function detail<T>(
  projectId: string,
  collection: Collection,
  id: string,
  signal: AbortSignal,
) {
  try {
    return (
      await apiClient.get<T>(ctURL(projectId, collection, id), { signal })
    ).data;
  } catch (error) {
    // The first page distinguishes a disabled endpoint from an unknown ID.
    if (isCtNotFound(error)) await list(projectId, collection, 1, signal);
    throw error;
  }
}

export const ctApi = {
  configuration: (projectId: string, signal: AbortSignal) =>
    summary<CtConfiguration>(projectId, "configuration", undefined, signal),
  configure: async (
    projectId: string,
    input: ConfigurationInput,
    key: string,
  ) =>
    (
      await apiClient.put<{ version: number; episode: string }>(
        ctURL(projectId, "configuration"),
        input,
        { headers: { "Idempotency-Key": key } },
      )
    ).data,
  overview: (
    projectId: string,
    episode: string | undefined,
    signal: AbortSignal,
  ) => summary<CtOverview>(projectId, "overview", episode, signal),
  budgets: (projectId: string, episode: string, signal: AbortSignal) =>
    summary<{ configured: boolean; results: LabelBudget[] }>(
      projectId,
      "label-budgets",
      episode,
      signal,
    ),
  qualityHistory: (
    projectId: string,
    page: number,
    signal: AbortSignal,
    episodeKey?: string,
  ) =>
    list<QualityPoint>(
      projectId,
      "quality-history",
      page,
      signal,
      undefined,
      episodeKey,
    ),
  windows: (
    projectId: string,
    page: number,
    signal: AbortSignal,
    episodeKey?: string,
  ) =>
    list<EvidenceWindow>(
      projectId,
      "evidence-windows",
      page,
      signal,
      undefined,
      episodeKey,
    ),
  window: (projectId: string, id: string, signal: AbortSignal) =>
    detail<EvidenceDetail>(projectId, "evidence-windows", id, signal),
  requests: (
    projectId: string,
    page: number,
    status: LabelRequestStatus | "all",
    signal: AbortSignal,
    episodeKey?: string,
  ) =>
    list<LabelRequestRow>(
      projectId,
      "label-requests",
      page,
      signal,
      status === "all" ? undefined : status,
      episodeKey,
    ),
  request: (projectId: string, id: string, signal: AbortSignal) =>
    detail<LabelRequestDetail>(projectId, "label-requests", id, signal),
  runs: (
    projectId: string,
    page: number,
    signal: AbortSignal,
    episodeKey?: string,
  ) =>
    list<MaintenanceRun>(
      projectId,
      "maintenance-runs",
      page,
      signal,
      undefined,
      episodeKey,
    ),
  run: (projectId: string, id: string, signal: AbortSignal) =>
    detail<MaintenanceRunDetail>(projectId, "maintenance-runs", id, signal),
  feedback: async (
    projectId: string,
    id: string,
    itemId: string,
    label: BinaryLabel,
    key: string,
  ) =>
    (
      await apiClient.post<FeedbackResult>(
        ctURL(projectId, "label-requests", id, "feedback"),
        { item_id: itemId, label },
        { headers: { "Idempotency-Key": key } },
      )
    ).data,
  cancel: async (projectId: string, id: string, key: string) =>
    (
      await apiClient.post<LabelRequestDetail>(
        ctURL(projectId, "label-requests", id, "cancel"),
        undefined,
        { headers: { "Idempotency-Key": key } },
      )
    ).data,
  evaluatorToken: async (projectId: string, id: string) =>
    (
      await apiClient.post<EvaluatorToken>(
        ctURL(projectId, "label-requests", id, "evaluator-token"),
      )
    ).data,
  inbox: async (
    projectId: string,
    status: string,
    purpose: string,
    page: number,
    signal: AbortSignal,
  ) =>
    (
      await apiClient.get<LabelingInboxResponse>(
        controlPlaneURL(
          `/projects/${encodeURIComponent(projectId)}/ct/labeling-inbox/`,
        ),
        { params: { status, purpose, page }, signal },
      )
    ).data,
  exportInboxCsv: async (projectId: string) =>
    (
      await apiClient.get<Blob>(
        controlPlaneURL(
          `/projects/${encodeURIComponent(projectId)}/ct/labeling-inbox/`,
        ),
        { params: { download: "csv" }, responseType: "blob" },
      )
    ).data,
  uploadFeedbackCsv: async (projectId: string, file: File, key: string) => {
    const form = new FormData();
    form.append("file", file);
    return (
      await apiClient.post<FeedbackUploadResponse>(
        controlPlaneURL(
          `/projects/${encodeURIComponent(projectId)}/ct/feedback/upload/`,
        ),
        form,
        { headers: { "Idempotency-Key": key } },
      )
    ).data;
  },
  runCommand: async (
    projectId: string,
    runId: string,
    action: "approve" | "reject" | "rollback",
  ) =>
    (
      await apiClient.post(
        ctURL(projectId, "maintenance-runs", runId, action),
        {},
        { headers: { "Idempotency-Key": crypto.randomUUID() } },
      )
    ).data,
  renameMaintenanceRun: async (
    projectId: string,
    runId: string,
    displayName: string | null,
  ) =>
    (
      await apiClient.patch<MaintenanceRun>(
        ctURL(projectId, "maintenance-runs", runId, "metadata"),
        { display_name: displayName },
      )
    ).data,
  reset: async (projectId: string) =>
    (
      await apiClient.delete<{ deleted: boolean }>(
        controlPlaneURL(`/projects/${encodeURIComponent(projectId)}/ct/`),
      )
    ).data,
};

import { isAxiosError } from "axios";
import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import type { Paginated } from "@/shared/types";
import type {
  BinaryLabel,
  EvidenceDetail,
  EvidenceWindow,
  EvaluatorToken,
  FeedbackResult,
  LabelRequestDetail,
  LabelRequestRow,
  LabelRequestStatus,
  MaintenanceRun,
  MaintenanceRunDetail,
} from "@/features/ct/types";

type Collection = "evidence-windows" | "label-requests" | "maintenance-runs";

export const isCtNotFound = (error: unknown) =>
  isAxiosError(error) && error.response?.status === 404;

export class CtDisabledError extends Error {}

const ctURL = (
  projectId: string,
  collection: Collection,
  id?: string,
  action?: string,
) =>
  controlPlaneURL(
    `/projects/${encodeURIComponent(projectId)}/ct/${collection}/${id ? `${encodeURIComponent(id)}/` : ""}${action ? `${action}/` : ""}`,
  );

async function list<T>(
  projectId: string,
  collection: Collection,
  page: number,
  signal: AbortSignal,
  status?: LabelRequestStatus,
) {
  try {
    const response = await apiClient.get<Paginated<T>>(
      ctURL(projectId, collection),
      {
        params: { page, status },
        signal,
      },
    );
    return response.data;
  } catch (error) {
    if (isCtNotFound(error)) {
      if (page === 1) throw new CtDisabledError();
      await list(projectId, collection, 1, signal, status);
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
  windows: (projectId: string, page: number, signal: AbortSignal) =>
    list<EvidenceWindow>(projectId, "evidence-windows", page, signal),
  window: (projectId: string, id: string, signal: AbortSignal) =>
    detail<EvidenceDetail>(projectId, "evidence-windows", id, signal),
  requests: (
    projectId: string,
    page: number,
    status: LabelRequestStatus | "all",
    signal: AbortSignal,
  ) =>
    list<LabelRequestRow>(
      projectId,
      "label-requests",
      page,
      signal,
      status === "all" ? undefined : status,
    ),
  request: (projectId: string, id: string, signal: AbortSignal) =>
    detail<LabelRequestDetail>(projectId, "label-requests", id, signal),
  runs: (projectId: string, page: number, signal: AbortSignal) =>
    list<MaintenanceRun>(projectId, "maintenance-runs", page, signal),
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
};

import { isAxiosError } from "axios";
import { getAuthSessionVersion, getTenantId } from "@/shared/api/authSession";
import { apiClient } from "@/shared/api/client";
import { controlPlaneURL } from "@/shared/api/config";
import type {
  ReplayAction,
  ReplayBundle,
  ReplayCatalog,
  ReplayMode,
  ReplaySession,
} from "@/features/experiments/types";

const base = controlPlaneURL("/experiments/replays/");
const detail = (id: string) => base + encodeURIComponent(id) + "/";

export function replayStatus(error: unknown) {
  return isAxiosError(error) ? error.response?.status : undefined;
}

type Command =
  | { bundle: ReplayBundle; mode: ReplayMode }
  | { session: ReplaySession; action: ReplayAction };

function checkSession(data: ReplaySession, id: string, projectId?: string) {
  if (
    !id ||
    data.id !== id ||
    !data.project_id ||
    (projectId && data.project_id !== projectId) ||
    !Number.isInteger(data.version) ||
    !Array.isArray(data.allowed_actions)
  )
    throw new Error();
  return data;
}

export const replayApi = {
  async list(signal: AbortSignal) {
    const { data } = await apiClient.get<ReplayCatalog>(base, { signal });
    if (
      !Array.isArray(data?.bundles) ||
      !Array.isArray(data?.sessions) ||
      data.bundles.some((bundle) => !Array.isArray(bundle.issues))
    )
      throw new Error();
    return {
      ...data,
      sessions: data.sessions.filter((session) => !("scenario_id" in session)),
    };
  },
  async get(id: string, signal: AbortSignal, projectId?: string) {
    const { data } = await apiClient.get<ReplaySession>(detail(id), { signal });
    if ("scenario_id" in data) throw new Error();
    return checkSession(data, id, projectId);
  },
  async rename(id: string, displayName: string | null) {
    const { data } = await apiClient.patch<ReplaySession>(
      `${detail(id)}metadata/`,
      { display_name: displayName },
    );
    return checkSession(data, id);
  },
  async command(this: void, command: Command) {
    const authVersion = getAuthSessionVersion();
    const session = "session" in command ? command.session : undefined;
    const url =
      "action" in command
        ? detail(command.session.id) + command.action + "/"
        : base;
    const body =
      "bundle" in command
        ? {
            project_id: command.bundle.project_id,
            bundle_id: command.bundle.id,
            episode_key: command.bundle.episode_key,
            checksum: command.bundle.checksum,
            expected_version: command.bundle.policy_version,
            mode: command.mode,
          }
        : { expected_version: command.session.version };

    // Keep an unanswered intent across reloads, scoped to this tab and account.
    const slot = JSON.stringify(["replay", getTenantId(), url, body]);
    const key = sessionStorage.getItem(slot) ?? crypto.randomUUID();
    sessionStorage.setItem(slot, key);
    try {
      const { data } = await apiClient.post<ReplaySession>(url, body, {
        headers: { "Idempotency-Key": key },
        timeout: 30_000,
      });
      if (authVersion !== getAuthSessionVersion()) throw new Error();
      checkSession(
        data,
        session?.id ?? data?.id,
        session?.project_id ?? body.project_id,
      );
      if (
        "bundle" in command &&
        (data.bundle_id !== command.bundle.id ||
          data.episode_key !== command.bundle.episode_key ||
          data.mode !== command.mode ||
          data.checksum !== command.bundle.checksum)
      )
        throw new Error();
      sessionStorage.removeItem(slot);
      return data;
    } catch (error) {
      const status = replayStatus(error);
      if (status && status >= 400 && status < 500 && status !== 408)
        sessionStorage.removeItem(slot);
      throw error;
    }
  },
};

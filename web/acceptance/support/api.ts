import { request, type APIRequestContext } from "@playwright/test";
import type { Account } from "./accounts";
import { API, WEB } from "./env";

export interface Reply {
  status: number;
  json: unknown;
  text: string;
}

export interface Api {
  call(
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<Reply>;
  dispose(): Promise<void>;
}

async function reply(
  response: Awaited<ReturnType<APIRequestContext["fetch"]>>,
): Promise<Reply> {
  const text = await response.text();
  const contentType = response.headers()["content-type"] ?? "";
  let json: unknown = null;
  if (contentType.includes("json")) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  return { status: response.status(), json, text };
}

// A browser-less client for assertions and for the cross-account probes. It
// signs in as the account itself: it holds no privilege the Web user lacks.
export async function apiFor(account: Account): Promise<Api> {
  const context = await request.newContext({
    baseURL: API,
    timeout: 20_000,
    maxRedirects: 0,
  });
  const login = await context.post("/api/auth/token/", {
    data: { email: account.email, password: account.password },
    headers: { "X-Requested-With": "XMLHttpRequest", Origin: WEB },
  });
  if (!login.ok())
    throw new Error(
      `API sign-in failed for account ${account.label}: ${login.status()}`,
    );
  let token = ((await login.json()) as { access: string }).access;
  return {
    async call(method, path, body, headers = {}) {
      const send = () =>
        context.fetch(path, {
          method,
          data: body,
          headers: { Authorization: `Bearer ${token}`, ...headers },
          failOnStatusCode: false,
        });
      const response = await send();
      if (response.status() !== 401) return reply(response);
      const refreshed = await context.post("/api/auth/token/refresh/", {
        data: {},
        headers: { "X-Requested-With": "XMLHttpRequest", Origin: WEB },
      });
      if (!refreshed.ok()) return reply(response);
      token = ((await refreshed.json()) as { access: string }).access;
      return reply(await send());
    },
    dispose: () => context.dispose(),
  };
}

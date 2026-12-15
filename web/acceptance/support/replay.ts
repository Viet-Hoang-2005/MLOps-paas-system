import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect } from "@playwright/test";
import type { Api } from "./api";
import { MODEL_DIR } from "./env";

export const REPLAYS = "/api/experiments/replays/";

interface Session {
  id: string;
  version: number;
  cursor: number;
  state: string;
  total_windows: number;
}

export async function createReplay(
  api: Api,
  project: string,
  revision: string,
  dataset: string,
  version: string,
): Promise<Session> {
  const baseline = `/api/projects/${project}/ct/configurations/${revision}/baseline/`;
  expect(
    (await api.call("POST", baseline, {})).status,
    "Start pinned baseline",
  ).toBe(202);
  await expect
    .poll(
      async () => {
        const current = await api.call("GET", baseline);
        return (current.json as { state?: string })?.state ?? current.status;
      },
      { timeout: 120_000 },
    )
    .toBe("ready");

  const scenarios = `/api/projects/${project}/replay/scenarios/`;
  const document = JSON.parse(
    readFileSync(
      resolve(
        MODEL_DIR,
        "../../services/control-plane/src/common/contracts/examples/v1/valid/scenario.bank-marketing-hgb.json",
      ),
      "utf8",
    ),
  );
  document.bindings = {
    policy_revision_id: revision,
    dataset_id: dataset,
    champion_version_id: version,
  };
  document.label_clock = { mode: "never" };
  document.limits.max_windows = 1;
  const preview = await api.call("POST", `${scenarios}preview/`, { document });
  expect(preview.status).toBe(200);
  expect(preview.json).toMatchObject({
    valid: true,
    blocked: [],
    windows: { count: 1 },
  });
  const sealed = await api.call("POST", scenarios, { document });
  expect(sealed.status).toBe(201);
  const body = {
    scenario_id: (sealed.json as { id: string }).id,
    mode: "step",
    rerun_of_session_id: null,
  };
  const headers = { "Idempotency-Key": randomUUID() };
  const created = await api.call("POST", REPLAYS, body, headers);
  expect(created.status).toBe(201);
  const session = created.json as Session;
  expect(created.json).toMatchObject({
    project_id: project,
    policy_revision_id: revision,
    dataset_id: dataset,
    version_id: version,
    state: "ready",
    execution_mode: "record_only",
    total_windows: 1,
  });
  const retry = await api.call("POST", REPLAYS, body, headers);
  expect(retry.status).toBe(201);
  expect(retry.json).toMatchObject({ id: session.id });
  return session;
}

export async function runReplay(api: Api, session: Session): Promise<void> {
  const path = `${REPLAYS}${session.id}/`;
  const reply = await api.call(
    "POST",
    `${path}advance/`,
    { expected_version: session.version },
    { "Idempotency-Key": randomUUID() },
  );
  expect(reply.status).toBe(200);
  await expect
    .poll(
      async () => {
        const detail = await api.call("GET", path);
        const progress = detail.json as Session & { run_id?: string | null };
        return {
          status: detail.status,
          state: progress?.state,
          cursor: progress?.cursor,
          run: progress?.run_id,
        };
      },
      { timeout: 180_000 },
    )
    .toEqual({
      status: 200,
      state: "completed",
      cursor: session.total_windows,
      run: null,
    });
}

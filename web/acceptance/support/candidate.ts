import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import Papa from "papaparse";
import type { Api } from "./api";
import { MODEL_SERVER } from "./env";
import { REPLAYS } from "./selfService";

interface Candidate {
  id: string;
  state: string;
  reason: string;
  candidate_version_id: string | null;
  deployment_id: string | null;
  can_approve: boolean;
  approval: unknown;
  gate: { status: string } | null;
  steps: Record<string, string>;
}

export async function candidateStatus(api: Api, session: string) {
  const reply = await api.call("GET", `${REPLAYS}${session}/candidate/`);
  expect(reply.status).toBe(200);
  return reply.json as Candidate | null;
}

export async function waitForCandidate(api: Api, session: string) {
  let candidate: Candidate | null = null;
  await expect
    .poll(
      async () => {
        candidate = await candidateStatus(api, session);
        return candidate && `${candidate.state}:${candidate.reason}`;
      },
      { timeout: 9 * 60_000, intervals: [2000, 5000, 10000] },
    )
    .toMatch(/^(awaiting_update|failed|held|expired|superseded):/);
  expect(candidate).toBeTruthy();
  return candidate as unknown as Candidate;
}

export async function expectChampion(
  api: Api,
  project: string,
  version: string,
) {
  await expect
    .poll(
      async () => {
        const health = await api.call(
          "GET",
          `${MODEL_SERVER}/projects/${project}/champion/health`,
        );
        const body = health.json as {
          model_version_id?: string;
          model_loaded?: boolean;
        };
        return [health.status, body?.model_loaded, body?.model_version_id];
      },
      { timeout: 30_000 },
    )
    .toEqual([200, true, version]);
}

export function stopCandidateRuntime(deployment: string) {
  expect(deployment).toMatch(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
  const name = `deploy-${deployment}`;
  const address = execFileSync(
    "docker",
    ["inspect", "--format", "{{.Name}} {{.State.Running}}", name],
    { encoding: "utf8" },
  ).trim();
  expect(address).toBe(`/${name} true`);
  execFileSync("docker", ["stop", "--time", "1", name], { timeout: 15_000 });
}

export async function verifyReport(
  page: Page,
  owner: Api,
  other: Api,
  session: string,
) {
  const path = `${REPLAYS}${session}/report/`;
  const result = await owner.call("GET", path);
  expect(result.status).toBe(200);
  const payload = result.json as {
    report: { report_id: string; session_id: string; windows: unknown[] };
    details: unknown;
  };
  expect(payload.report.session_id).toBe(session);
  expect(payload.report.windows.length).toBeGreaterThan(0);
  await page.getByRole("button", { name: "View report" }).click();
  const panel = page.getByTestId("replay-report");
  await expect(panel).toBeVisible();
  expect((await other.call("GET", path)).status).toBe(404);
  for (const format of ["json", "csv"] as const) {
    expect((await other.call("GET", `${path}?download=${format}`)).status).toBe(
      404,
    );
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      panel.getByTestId(`report-export-${format}`).click(),
    ]);
    expect(download.suggestedFilename()).toBe(`replay-${session}.${format}`);
    const body = await readFile(await download.path(), "utf8");
    if (format === "json") {
      const exported = JSON.parse(body) as typeof payload;
      expect(exported.report).toMatchObject({
        report_id: payload.report.report_id,
        session_id: session,
        windows: payload.report.windows,
      });
    } else {
      const csv = Papa.parse<{ section: string; data_json: string }>(body, {
        header: true,
        skipEmptyLines: true,
      });
      expect(csv.errors).toEqual([]);
      const metadata = csv.data.find(({ section }) => section === "report");
      expect(JSON.parse(metadata?.data_json ?? "{}")).toMatchObject({
        report_id: payload.report.report_id,
        session_id: session,
      });
      expect(
        csv.data.filter(({ section }) => section === "window"),
      ).toHaveLength(payload.report.windows.length);
    }
  }
  return payload.report.report_id;
}

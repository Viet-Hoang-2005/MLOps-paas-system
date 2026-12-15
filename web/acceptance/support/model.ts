import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import Papa from "papaparse";
import type { Api } from "./api";
import { MODEL_DIR } from "./env";

// The M0 artifact set (docs/dev/self-service-third-model.md §3): one file per
// upload field. Each field is found by its visible title, not by DOM position.
const MODEL_FILES: { title: RegExp; file: string }[] = [
  { title: /raw model artifact/i, file: "artifacts/model.joblib" },
  { title: /calibration/i, file: "artifacts/calibration.json" },
  { title: /label mapping/i, file: "artifacts/label_mapping.json" },
  { title: /input schema/i, file: "artifacts/input_schema.json" },
  { title: /metrics\.json/i, file: "artifacts/metrics.json" },
  { title: /params\.json/i, file: "artifacts/params.json" },
  { title: /model insights/i, file: "artifacts/model_insights.json" },
];

async function attach(page: Page, title: RegExp, path: string): Promise<void> {
  const field = page
    .locator("div,label")
    .filter({ has: page.locator("input[type=file]") })
    .filter({ hasText: title })
    .last();
  await field.locator("input[type=file]").first().setInputFiles(path);
}

export function bankSample(account: "A" | "B", delimiter: "," | ";") {
  const sample = Papa.parse<string[]>(
    readFileSync(
      join(MODEL_DIR, "fixtures/bank-additional-sample.csv"),
      "utf8",
    ),
    {
      delimiter: ";",
      skipEmptyLines: true,
    },
  );
  expect(sample.errors).toEqual([]);
  const [header, ...rows] = sample.data;
  return Papa.unparse(
    [header, ...rows.filter((_, i) => i % 2 === (account === "A" ? 0 : 1))],
    { delimiter },
  );
}

export async function createProjectThroughWeb(
  page: Page,
  name: string,
  account: "A" | "B",
): Promise<string> {
  await page.goto("/dashboard/projects/new");
  await page.getByPlaceholder(/CICIDS Classifier/i).fill(name);
  for (const { title, file } of MODEL_FILES)
    await attach(page, title, join(MODEL_DIR, file));
  await page.locator('input[type=file][accept=".csv"]').setInputFiles({
    name: `reference-${account}.csv`,
    mimeType: "text/csv",
    buffer: Buffer.from(bankSample(account, ",")),
  });
  const save = page.getByRole("button", { name: /^save preview$/i });
  await expect(save).toBeEnabled();
  const [created] = await Promise.all([
    page.waitForResponse(
      (response) => {
        const path = new URL(response.url()).pathname;
        return (
          response.request().method() === "POST" &&
          (path === "/api/projects/" ||
            (path === "/api/projects/preview/upload-urls/" && !response.ok()))
        );
      },
      { timeout: 45_000 },
    ),
    save.click(),
  ]);
  expect(created.status(), "Create Project with uploaded artifacts").toBe(201);
  return ((await created.json()) as { id: string }).id;
}

export interface ExpectedScores {
  calibration_version: string;
  decision_threshold: number;
  class_mapping: unknown;
  rows: {
    row_id: number | null;
    features: Record<string, unknown>;
    positive_class_probability: number;
    label: string;
  }[];
}

export function expectedScores(): ExpectedScores {
  return JSON.parse(
    readFileSync(join(MODEL_DIR, "fixtures/expected_scores.json"), "utf8"),
  ) as ExpectedScores;
}

// Build and Register and Deploy, all through the deployment pages.
export async function buildRegisterDeploy(
  page: Page,
  projectId: string,
  ids: {
    api: Api;
    buildId?: string;
    versionId?: string;
    deploymentId?: string;
  },
): Promise<void> {
  await page.goto(
    `/dashboard/deployment/build/new?projectId=${projectId}&source=preview`,
  );
  await page.getByRole("button", { name: /^build image$/i }).click();
  await expect(page).toHaveURL(/buildId=/);
  const buildId = new URL(page.url()).searchParams.get("buildId");
  if (!buildId) throw new Error("The build page did not expose the build id");
  ids.buildId = buildId;
  await expect(
    page
      .getByText(
        /^build completed successfully$|^build failed$|^build was cancelled$/i,
      )
      .first(),
  ).toHaveText(/^build completed successfully$/i, { timeout: 8 * 60_000 });
  await page.getByRole("button", { name: /^register model$/i }).click();
  await expect
    .poll(
      async () => {
        const result = await ids.api.call("GET", `/api/builds/${buildId}/`);
        const build = result.json as {
          registration_status?: string;
          version_id?: string;
        };
        ids.versionId = build?.version_id;
        return build?.registration_status ?? result.status;
      },
      { timeout: 90_000 },
    )
    .toBe("registered");
  const runPath = `/dashboard/deployment/run/${projectId}/${buildId}`;
  if (new URL(page.url()).pathname !== runPath) await page.goto(runPath);
  const [response] = await Promise.all([
    page.waitForResponse(
      (reply) =>
        reply.request().method() === "POST" &&
        new URL(reply.url()).pathname === "/api/deployments/",
    ),
    page.getByRole("button", { name: /^deploy$/i }).click(),
  ]);
  expect(
    response.ok(),
    `Deployment creation returned ${response.status()}`,
  ).toBe(true);
  const deployment = (await response.json()) as {
    id: string;
    version_id?: string;
  };
  ids.deploymentId = deployment.id;
  ids.versionId = deployment.version_id;
  await expect(
    page.getByText(/^deployment succeeded$|^deploy failed$/i).first(),
  ).toHaveText(/^deployment succeeded$/i, { timeout: 4 * 60_000 });
}

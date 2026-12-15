import { expect, type Page } from "@playwright/test";
import Papa from "papaparse";
import { bankSample, expectedScores } from "./model";

export const REPLAYS = "/api/experiments/replays/";
export type Tab = "datasets" | "revisions" | "replay";

export async function openTab(page: Page, id: string, tab: Tab) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (reply) =>
        new URL(reply.url()).pathname ===
        `/api/projects/${id}/ct/configuration/access/`,
    ),
    page.goto(`/dashboard/projects/${id}/ct?tab=${tab}`),
  ]);
  expect(response.status()).toBe(200);
  const access = (await response.json()) as Record<Tab, boolean> & {
    baseline: boolean;
  };
  if (!access[tab])
    await expect(
      page.getByText("Self-service is not enabled for this account."),
    ).toBeVisible();
  return access;
}

async function choose(page: Page, field: string, option: string | RegExp) {
  await page.getByRole("combobox", { name: field, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function clickAndRead(
  page: Page,
  button: string,
  method: string,
  path: string | RegExp,
  status: number,
) {
  const [response] = await Promise.all([
    page.waitForResponse((reply) => {
      const pathname = new URL(reply.url()).pathname;
      return (
        reply.request().method() === method &&
        (typeof path === "string" ? pathname === path : path.test(pathname))
      );
    }),
    page.getByRole("button", { name: button, exact: true }).click(),
  ]);
  expect(response.status(), `${method} ${path}`).toBe(status);
  return response.json();
}

export async function uploadThroughWeb(
  page: Page,
  project: string,
  account: "A" | "B",
) {
  const title = `acceptance-${account}.csv`;
  const {
    data: [headers, ...samples],
  } = Papa.parse<string[]>(bankSample(account, ";"), { delimiter: ";" });
  const labelIndex = headers.indexOf("y");
  // Give each account a full 16-row Replay window while preserving its own sample data.
  const rows = [...samples, ...samples];
  const features = [
    ["sample", ...headers.filter((_, i) => i !== labelIndex)],
    ...rows.map((row, index) => [
      String(index),
      ...row.filter((_, i) => i !== labelIndex),
    ]),
  ];
  const { class_mapping } = expectedScores();
  const classes = class_mapping as Record<"0" | "1", string>;
  const labels = [
    ["sample", "y"],
    ...rows.map((row, index) => [
      String(index),
      classes[row[labelIndex] === "yes" ? "1" : "0"],
    ]),
  ];
  await page.getByRole("button", { name: "Upload CSV", exact: true }).click();
  await choose(page, "Champion Version", "1");
  for (const [name, file, values] of [
    ["Data file", title, features],
    ["Separate label file", `labels-${account}.csv`, labels],
  ] as const) {
    await page
      .getByRole("button", { name: new RegExp(`^${name}`) })
      .locator("input[type=file]")
      .setInputFiles({
        name: file,
        mimeType: "text/csv",
        buffer: Buffer.from(Papa.unparse(values, { delimiter: ";" })),
      });
  }
  await choose(page, "Sample ID", "sample");
  await choose(page, "Label column", "y");
  await page.getByLabel("Positive label value").fill(classes["1"]);
  await page.getByLabel("Negative label value").fill(classes["0"]);
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const pattern = new RegExp(
    `^/api/projects/${project}/datasets/[a-f0-9-]+/mapping/$`,
  );
  const mapped = (await clickAndRead(
    page,
    "Upload and validate",
    "PUT",
    pattern,
    200,
  )) as { id: string };
  await expect(page.getByText("Ready", { exact: true })).toBeVisible({
    timeout: 90_000,
  });
  return { id: mapped.id, title };
}

export async function publishThroughWeb(
  page: Page,
  project: string,
  dataset: string,
) {
  await page.getByRole("button", { name: "New B4 draft" }).click();
  await choose(page, "Champion Version", "1");
  await choose(
    page,
    "Dataset",
    new RegExp(`^${dataset.replace(".", "\\.")} ·`),
  );
  await page.getByLabel("Rows per window").fill("16");
  await page.getByLabel("Audit interval").fill("1");
  await page.getByLabel("Positive labels", { exact: true }).fill("16");
  const validated = (await clickAndRead(
    page,
    "Validate",
    "POST",
    new RegExp(
      `^/api/projects/${project}/ct/configurations/[a-f0-9-]+/validate/$`,
    ),
    200,
  )) as { state: string };
  expect(validated.state).toBe("validated");
  const pattern = new RegExp(
    `^/api/projects/${project}/ct/configurations/[a-f0-9-]+/publish/$`,
  );
  const published = (await clickAndRead(
    page,
    "Publish",
    "POST",
    pattern,
    200,
  )) as { id: string; state: string };
  expect(published.state).toBe("published");
  return published.id;
}

export async function computeBaselineThroughWeb(
  page: Page,
  project: string,
  revision: string,
) {
  await clickAndRead(
    page,
    "Compute baseline",
    "POST",
    `/api/projects/${project}/ct/configurations/${revision}/baseline/`,
    202,
  );
  await expect(page.getByText("Ready", { exact: true })).toBeVisible({
    timeout: 120_000,
  });
}

export async function createReplayThroughWeb(
  page: Page,
  project: string,
  dataset: string,
) {
  await page.getByRole("button", { name: "New scenario" }).click();
  await page.getByLabel("Scenario name").fill("Acceptance replay");
  await choose(page, "Dataset snapshots", dataset);
  await choose(page, "Revision history", /B4 policy/);
  await page.getByLabel("Maximum windows").fill("1");
  await page.getByLabel("Label delay (windows)").fill("0");
  const path = `/api/projects/${project}/replay/scenarios/`;
  const preview = await clickAndRead(
    page,
    "Preview",
    "POST",
    `${path}preview/`,
    200,
  );
  expect(preview).toMatchObject({
    valid: true,
    blocked: [],
    windows: { count: 1 },
  });
  await clickAndRead(page, "Save scenario", "POST", path, 201);
  return (await clickAndRead(page, "Create run", "POST", REPLAYS, 201)) as {
    id: string;
    version: number;
  };
}

export async function runReplayThroughWeb(page: Page, id: string) {
  await clickAndRead(page, "Step", "POST", `${REPLAYS}${id}/advance/`, 200);
  await expect(page.getByText("1 of 1 windows processed")).toBeVisible({
    timeout: 180_000,
  });
  await expect(page.getByText("Completed", { exact: true })).toBeVisible();
}

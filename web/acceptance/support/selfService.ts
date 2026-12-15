import { createHash } from "node:crypto";
import { expect, type Page, type Locator } from "@playwright/test";
import Papa from "papaparse";
import { expectedScores } from "./model";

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

export async function choose(
  page: Page,
  field: string,
  option: string | RegExp,
) {
  await page.getByRole("combobox", { name: field, exact: true }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function clickAndRead(
  page: Page,
  button: string | Locator,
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
    (typeof button === "string"
      ? page.getByRole("button", { name: button, exact: true })
      : button
    ).click(),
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
  const { class_mapping, rows, decision_threshold } = expectedScores();
  const classes = class_mapping as Record<"0" | "1", string>;
  const headers = Object.keys(rows[0].features);
  const features: (string | number)[][] = [["sample", ...headers]];
  const labels = [["sample", "y"]];
  const limits = [200, 24, 24, 24, 24, 256];
  const counts = limits.map(() => 0);
  for (
    let index = 0;
    counts.some((count, split) => count < limits[split]);
    index++
  ) {
    const id = `${account}-${index}`;
    const draw = (kind: string) =>
      createHash("sha256")
        .update(JSON.stringify([1701, kind, id]))
        .digest()
        .readBigUInt64BE();
    const bucket = Number(draw("split") % 100n);
    const split = [40, 50, 60, 70, 80, 100].findIndex((edge) => bucket < edge);
    if (counts[split] >= limits[split]) continue;
    counts[split]++;
    // Distinct feature rows and 10% label noise keep every split different and Platt scaling convergent.
    const row = rows[Number(draw("row") % BigInt(rows.length))];
    // Keep the Champion correct on reference data and reverse the labels elsewhere to exercise B4 and Gate.
    const positive =
      (row.positive_class_probability >= decision_threshold ===
        (bucket >= 60 && bucket < 70)) !==
      (draw("noise") % 10n === 0n);
    features.push([
      id,
      ...headers.map((header) => String(row.features[header])),
    ]);
    labels.push([id, classes[positive ? "1" : "0"]]);
  }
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
    timeout: 240_000,
  });
}

export async function publishCandidateThroughWeb(page: Page, project: string) {
  await page.goto(`/dashboard/projects/${project}/ct?tab=automation`);
  await choose(page, "After the Candidate passes", "Manual approval");
  await page
    .getByRole("button", { name: "Freeze recipe and save policy draft" })
    .click();
  await expect(page).toHaveURL(/tab=revisions.*revision=/);
  await page.getByLabel("Rows per window").fill("256");
  await page.getByLabel("Positive labels", { exact: true }).fill("1");
  await page.getByLabel("Second round").fill("0");
  await page.getByRole("button", { name: "JSON", exact: true }).click();
  const policy = page.getByLabel("Policy JSON");
  const doc = JSON.parse(await policy.inputValue());
  // Reversed labels make the estimator and the revealed error disagree by design; one round must decide.
  doc.thresholds.tau_disagree = 1;
  Object.assign(doc.retrain, { min_rows: 16, min_positives: 2 });
  Object.assign(doc.gate, { min_rows: 16, min_positives: 2 });
  await policy.fill(JSON.stringify(doc));
  const root = `/api/projects/${project}/ct/configurations/`;
  const validated = await clickAndRead(
    page,
    "Validate",
    "POST",
    new RegExp(`^${root}[a-f0-9-]+/validate/$`),
    200,
  );
  expect(validated.state).toBe("validated");
  const published = await clickAndRead(
    page,
    "Publish",
    "POST",
    new RegExp(`^${root}[a-f0-9-]+/publish/$`),
    200,
  );
  expect(published.state).toBe("published");
  await computeBaselineThroughWeb(page, project, published.id);
  return published.id as string;
}

export async function createReplayThroughWeb(
  page: Page,
  project: string,
  dataset: string,
  trial = false,
) {
  if (!trial) await page.getByRole("button", { name: "New scenario" }).click();
  await page.getByLabel("Scenario name").fill("Acceptance replay");
  if (!trial) {
    await choose(page, "Dataset snapshots", dataset);
    await choose(page, "Revision history", /B4 policy/);
  }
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
  return (await clickAndRead(
    page,
    trial ? page.getByTestId("automation-trial") : "Create run",
    "POST",
    REPLAYS,
    201,
  )) as {
    id: string;
    version: number;
  };
}

export async function stepReplayThroughWeb(page: Page, id: string) {
  await clickAndRead(page, "Step", "POST", `${REPLAYS}${id}/advance/`, 200);
}

export async function runReplayThroughWeb(page: Page, id: string) {
  await stepReplayThroughWeb(page, id);
  await expect(page.getByText("1 of 1 windows processed")).toBeVisible({
    timeout: 180_000,
  });
  await expect(page.getByText("Completed", { exact: true })).toBeVisible();
}

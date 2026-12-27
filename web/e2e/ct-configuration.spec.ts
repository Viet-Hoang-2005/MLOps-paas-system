import type { Page } from "@playwright/test";
import type { CtConfiguration } from "../src/features/ct/types";
import { expect, isLiveMode, test } from "./fixtures/auth";

const project = "project-diabetes";
const root = `/dashboard/projects/${project}/ct`;
const api = `/api/projects/${project}/ct/`;
const endpoint = `${api}configuration/`;
const champion_id = "11111111-1111-4111-8111-111111111111";
const resources = { bundle_id: "a".repeat(64), lock_id: "b".repeat(64) };
const pair = { snapshot_id: "c".repeat(64), recipe_id: "d".repeat(64) };
const baseline = {
  ...resources,
  model: "diabetes-logreg",
  calibration_version: "v1-calibration",
  threshold: 0.11,
  pilot: {
    window_size: 512,
    audit_k: 3,
    m1: 96,
    m2: 128,
    min_positive_labels: 1,
    delta_keep: 0.02,
    delta_harm: 0.06,
    tau_disagree: 0.05,
    train_rows: 200,
    gate_rows: 300,
    pool_percent: { verify: 60, train: 20, gate: 20 },
  },
};
const initial: CtConfiguration = {
  version: 0,
  current: null,
  champion_id,
  champion_version: "v1",
  choices: [{ ...baseline, automation: pair }],
  profiles: ["small", "medium"],
  missing: [],
  automation_missing: [],
};
const settings = {
  champion_id,
  mode: "replay" as const,
  seed: 1701,
  window_seconds: 900,
  grace_seconds: 120,
  deadline: "2099-01-01T05:00:00+00:00",
};
const quota = { verify: 896, train: 220, gate: 330 };
const observation = {
  ...baseline,
  ...settings,
  quota,
  episode: "first",
  recipe_id: null,
  snapshot_id: null,
  training_cpu_profile: null,
};

async function activate(page: Page) {
  const sent = page.waitForRequest(
    (request) =>
      request.method() === "PUT" &&
      new URL(request.url()).pathname === endpoint,
  );
  await page.getByRole("button", { name: "Activate episode" }).click();
  const request = await sent;
  expect(await request.headerValue("Idempotency-Key")).toBeTruthy();
  return request;
}

test.describe("CT configuration", () => {
  test.skip(
    isLiveMode,
    "Uses a mocked project and never provisions live episodes",
  );
  test.beforeEach(async ({ page }) => {
    await page.route(`**${endpoint}access/`, (route) =>
      route.fulfill({ json: { research: true } }),
    );
  });

  test("opens the empty overview, activates B4 and reads back the saved episode", async ({
    page,
  }) => {
    let state = initial;
    await page.route(`**${api}overview/`, (route) =>
      route.fulfill({ json: { configured: false } }),
    );
    await page.route(`**${endpoint}`, (route) => {
      if (route.request().method() === "PUT") {
        state = {
          ...initial,
          version: 1,
          current: { ...observation, ...pair, training_cpu_profile: "medium" },
        };
        return route.fulfill({ json: { version: 1, episode: "first" } });
      }
      return route.fulfill({ json: state });
    });
    await page.goto(root);
    await page.getByRole("button", { name: "Configure this project" }).click();
    await expect(page).toHaveURL(`${root}/configure?tab=configuration`);
    await page.getByText("Locked Pilot parameters").click();
    await expect(page.getByText("512", { exact: true })).toBeVisible();
    await page.getByRole("combobox", { name: "Automation" }).click();
    await page.getByRole("option", { name: /Automated retraining/ }).click();
    await page.getByRole("combobox", { name: "CPU profile" }).click();
    await page.getByRole("option", { name: "medium" }).click();
    await page.getByRole("combobox", { name: "Mode", exact: true }).click();
    await page.getByRole("option", { name: "Replay" }).click();
    await page.getByLabel("Episode", { exact: true }).fill("first");
    const deadline = "2099-01-01T12:00:00+07:00";
    await page.getByLabel("Deadline with UTC offset").fill(deadline);
    await page.getByLabel("Verification quota").fill("896");
    await page.getByLabel("Training quota").fill("220");
    await page.getByLabel("Evaluation gate quota").fill("330");
    const request = await activate(page);
    expect(request.postDataJSON()).toEqual({
      ...settings,
      ...quota,
      ...resources,
      ...pair,
      deadline,
      expected_version: 0,
      episode: "first",
      training_cpu_profile: "medium",
    });
    await expect(
      page.getByText("Saved episode first · Policy 1"),
    ).toBeVisible();
    await expect(page.getByLabel("Deadline with UTC offset")).toHaveValue(
      settings.deadline,
    );
    await expect(
      page.getByRole("link", { name: "first", exact: true }),
    ).toHaveAttribute("href", `${root}?tab=overview&episode_key=first`);
  });

  test("blocks stale observation edits until reload and uses the new version", async ({
    page,
  }) => {
    const state: CtConfiguration = {
      ...initial,
      version: 1,
      current: observation,
      profiles: [],
      automation_missing: ["watchers"],
    };
    await page.route(`**${endpoint}`, (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({ json: state });
      if (state.version === 1) {
        state.version = 2;
        state.current = { ...observation, episode: "second" };
        return route.fulfill({
          status: 409,
          json: {
            error: {
              code: "conflict",
              detail:
                "The active Champion or policy changed. Reload configuration.",
            },
          },
        });
      }
      state.version = 3;
      state.current = { ...observation, episode: "third" };
      return route.fulfill({ json: { version: 3, episode: "third" } });
    });
    await page.goto(`${root}?tab=configuration`);
    await expect(page.getByText("Only observation is available")).toBeVisible();
    await page.getByRole("combobox", { name: "Automation" }).click();
    await expect(
      page.getByRole("option", { name: /Automated retraining/ }),
    ).toBeDisabled();
    await page.keyboard.press("Escape");
    const episode = page.getByLabel("Episode", { exact: true });
    await episode.fill("draft");
    const stale = await activate(page);
    expect(stale.postDataJSON()).toEqual({
      ...settings,
      ...quota,
      ...resources,
      expected_version: 1,
      episode: "draft",
    });
    await expect(
      page.getByRole("alert").filter({ hasText: "Configuration conflict" }),
    ).toContainText("The active Champion or policy changed.");
    await expect(
      page.getByRole("button", { name: "Activate episode" }),
    ).toBeDisabled();
    await expect(episode).toBeDisabled();
    await page.getByRole("button", { name: "Reload configuration" }).click();
    await expect(episode).toHaveValue("second");
    await episode.fill("third");
    const fresh = await activate(page);
    expect(fresh.postDataJSON()).toEqual({
      ...settings,
      ...quota,
      ...resources,
      expected_version: 2,
      episode: "third",
    });
    expect(await fresh.headerValue("Idempotency-Key")).not.toEqual(
      await stale.headerValue("Idempotency-Key"),
    );
    await expect(
      page.getByText("Saved episode third · Policy 3"),
    ).toBeVisible();
  });

  test("keeps saved settings read-only when observation prerequisites are missing", async ({
    page,
  }) => {
    const state: CtConfiguration = {
      ...initial,
      version: 1,
      current: observation,
      champion_id: null,
      champion_version: null,
      choices: [],
      profiles: [],
      missing: ["champion", "drift"],
      automation_missing: ["pair"],
    };
    await page.route(`**${endpoint}`, (route) =>
      route.fulfill({ json: state }),
    );
    await page.goto(`${root}?tab=configuration`);
    await expect(page.getByText(/Deploy a Champion first/)).toContainText(
      "enable the drift watcher",
    );
    await page.getByText("View saved settings").click();
    await expect(page.getByTitle(champion_id)).toBeVisible();
    await expect(page.getByText(baseline.calibration_version)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Activate episode" }),
    ).toHaveCount(0);
    await expect(page.getByRole("spinbutton")).toHaveCount(0);
  });
});

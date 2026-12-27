import { expect, isLiveMode, test } from "./fixtures/auth";
import { installMockApi } from "./fixtures/mockApi";
import { benchmark, bundle, replay } from "../test/fixtures/experiments";
import type { ReplaySession } from "../src/features/experiments/types";

const catalog = "/dashboard/experiments";
const detail = catalog + "/replays/" + replay.id;
const reports = "**/api/experiments/benchmarks/";
const replays = "**/api/experiments/replays/";
const session = replays + replay.id + "/";
const denied = {
  status: 403,
  json: {
    error: {
      code: "permission_denied",
      detail: "You do not have permission to perform this action.",
    },
  },
};
const running: ReplaySession = {
  ...replay,
  version: replay.version + 1,
  state: "running",
  allowed_actions: ["pause", "stop"],
  wait_reason: "Waiting for the next window.",
};

test.skip(isLiveMode, "Uses deterministic replay responses");

test.beforeEach(async ({ page }) => {
  await page.route(reports, (route) => route.fulfill(denied));
  await page.route(replays, (route) => route.fulfill(denied));
});

test("hides Experiments without either permission and rejects a direct replay URL", async ({
  page,
}) => {
  await page.route(session, (route) => route.fulfill(denied));
  await page.goto(catalog);
  await expect(page.getByText("Research access required")).toBeVisible();
  await expect(page.getByRole("link", { name: "Experiments" })).toHaveCount(0);
  await page.goto(detail);
  await expect(page.getByText("Replay access required")).toBeVisible();
});

test("report-only users retain the benchmark catalog", async ({ page }) => {
  await page.route(reports, (route) => route.fulfill({ json: [benchmark] }));
  await page.goto("/dashboard/projects");
  await page.getByRole("link", { name: "Experiments" }).click();
  await expect(
    page.getByRole("link", { name: benchmark.name }),
  ).toHaveAttribute("href", catalog + "/benchmarks/report");
  await expect(page.getByText("Replay Console")).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("distinguishes unavailable and empty replay catalogs", async ({
  page,
}) => {
  let offline = true;
  await page.route(replays, (route) =>
    route.fulfill(
      offline
        ? { status: 503, json: {} }
        : { json: { bundles: [], sessions: [] } },
    ),
  );
  await page.goto(catalog);
  await expect(page.getByText("Could not load replay data")).toBeVisible();
  offline = false;
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("No replay bundles available")).toBeVisible();
  await expect(page.getByText("No replay sessions yet")).toBeVisible();
});

test("replay-only users select an eligible bundle, create, reload and reopen", async ({
  page,
}) => {
  const sessions: ReplaySession[] = [];
  const created: ReplaySession = {
    ...replay,
    mode: "continuous",
    state: "ready",
    allowed_actions: ["start"],
    cursor: 0,
    run_id: null,
    window_id: null,
  };
  const blocked = {
    ...bundle,
    id: "blocked",
    scenario: "S1",
    issues: ["Champion unavailable"],
  };
  await page.route(replays, (route) => {
    const request = route.request();
    if (request.method() === "GET")
      return route.fulfill({ json: { bundles: [blocked, bundle], sessions } });
    expect(request.headers()["idempotency-key"]).toBeTruthy();
    expect(request.postDataJSON()).toEqual({
      project_id: bundle.project_id,
      bundle_id: bundle.id,
      episode_key: bundle.episode_key,
      checksum: bundle.checksum,
      expected_version: bundle.policy_version,
      mode: "continuous",
    });
    sessions.push(created);
    return route.fulfill({ status: 201, json: created });
  });
  await page.route(session, (route) => route.fulfill({ json: created }));
  await page.goto("/dashboard/projects");
  await page.getByRole("link", { name: "Experiments" }).click();
  const create = page.getByRole("button", { name: "Create replay" });
  await expect(create).toBeDisabled();
  await page.getByRole("combobox", { name: "Demo project" }).click();
  await page.getByRole("option", { name: bundle.project_name }).click();
  const select = page.getByRole("combobox", { name: "Bundle" });
  await select.click();
  await page.getByRole("option", { name: /S1/ }).click();
  await expect(page.getByText("Champion unavailable")).toBeVisible();
  await expect(create).toBeDisabled();
  await select.click();
  await page.getByRole("option", { name: /S3/ }).click();
  await page.getByRole("combobox", { name: "Replay mode" }).click();
  await page.getByRole("option", { name: "Continuous" }).click();
  await page.reload();
  await expect(page.getByText("Ready for B4 replay")).toBeVisible();
  await expect(page.getByText(bundle.checksum)).toBeVisible();
  await create.click();
  await expect(page).toHaveURL(detail);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Start", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Next window" })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Experiments" }).click();
  await page.getByRole("link", { name: /Diabetes demo/ }).click();
  await expect(page).toHaveURL(detail);
  expect(sessions).toHaveLength(1);
});

test("continuous replay follows server actions through pause and resume", async ({
  page,
}) => {
  let current: ReplaySession = {
    ...replay,
    mode: "continuous",
    state: "ready",
    allowed_actions: ["start"],
  };
  await page.route(session, (route) => route.fulfill({ json: current }));
  await page.goto(detail);
  const keys = new Set<string>();
  for (const [action, name, state, next] of [
    ["start", "Start", "running", "pause"],
    ["pause", "Pause", "paused", "resume"],
    ["resume", "Resume", "running", "pause"],
  ] as const) {
    await page.route(session + action + "/", (route) => {
      const request = route.request();
      expect(request.postDataJSON()).toEqual({
        expected_version: current.version,
      });
      keys.add(request.headers()["idempotency-key"]);
      current = {
        ...current,
        version: current.version + 1,
        state,
        allowed_actions: [next, "stop"],
      };
      return route.fulfill({ json: current });
    });
    await page.getByRole("button", { name, exact: true }).click();
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(
      0,
    );
  }
  expect(keys.size).toBe(3);
});

test("a dropped creation response recovers the committed session without a second POST", async ({
  page,
}) => {
  const sessions: ReplaySession[] = [];
  await page.route(replays, (route) => {
    if (route.request().method() === "POST") {
      sessions.push({
        ...replay,
        version: 1,
        cursor: 0,
        state: "ready",
        window_id: null,
        run_id: null,
      });
      return route.abort("failed");
    }
    const issues = sessions.length
      ? ["This project already has a replay or maintenance run in progress."]
      : [];
    return route.fulfill({
      json: { bundles: [{ ...bundle, issues }], sessions },
    });
  });
  await page.route(session, (route) => route.fulfill({ json: sessions[0] }));
  await page.goto(
    catalog + "?project=" + bundle.project_id + "&bundle=" + bundle.id,
  );
  const create = page.getByRole("button", { name: "Create replay" });
  await create.click();
  await expect(page.getByText(/This project already has/)).toBeVisible();
  await expect(create).toBeDisabled();
  await page.getByRole("link", { name: /Diabetes demo/ }).click();
  await expect(page).toHaveURL(detail);
  await page.reload();
  await expect(page.getByText("0 of 12 windows complete")).toBeVisible();
  expect(sessions).toHaveLength(1);
});

test("a double click sends one advance and retry after reload reads beyond the receipt", async ({
  page,
}) => {
  let current = replay;
  const keys: string[] = [];
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route(session, (route) => route.fulfill({ json: current }));
  await page.route(session + "advance/", async (route) => {
    const request = route.request();
    keys.push(request.headers()["idempotency-key"]);
    expect(request.postDataJSON()).toEqual({ expected_version: 8 });
    if (keys.length === 1) {
      await pending;
      return route.abort("failed");
    }
    current = { ...current, cursor: 4, version: 10 };
    return route.fulfill({ json: running });
  });
  await page.goto(detail);
  const next = page.getByRole("button", { name: "Next window" });
  await next.dblclick();
  await expect(next).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Stop", exact: true }),
  ).toBeDisabled();
  await expect.poll(() => keys.length).toBe(1);
  finish();
  await expect(page.getByText(/No confirmation received/)).toBeVisible();
  await page.reload();
  await next.click();
  await expect(page.getByText("4 of 12 windows complete")).toBeVisible({
    timeout: 3500,
  });
  expect(keys[0]).toBeTruthy();
  expect(keys).toEqual([keys[0], keys[0]]);
});

test("two tabs advance the same version once, recover from a lost response and reload", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await installMockApi(other, { authenticated: true });
  let current = replay;
  const keys = new Set<string>();
  const tabs = [page, other];
  let release!: () => void;
  const bothSubmitted = new Promise<void>((resolve) => {
    release = resolve;
  });
  for (const tab of tabs) {
    await tab.route(reports, (route) => route.fulfill(denied));
    await tab.route(replays, (route) =>
      route.fulfill({ json: { bundles: [], sessions: [current] } }),
    );
    await tab.route(session, (route) => route.fulfill({ json: current }));
    await tab.route(session + "advance/", async (route) => {
      const request = route.request();
      const key = request.headers()["idempotency-key"];
      expect(key).toBeTruthy();
      keys.add(key);
      expect(request.postDataJSON()).toEqual({
        expected_version: replay.version,
      });
      if (tab === other) release();
      await bothSubmitted;
      if (request.postDataJSON().expected_version === current.version) {
        current = running;
        return route.abort("failed");
      }
      return route.fulfill({
        status: 409,
        json: {
          error: {
            code: "conflict",
            detail: "Refresh the replay before issuing this command.",
          },
        },
      });
    });
  }
  await Promise.all(tabs.map((tab) => tab.goto(detail)));
  await page.getByRole("button", { name: "Next window" }).click();
  await expect.poll(() => keys.size).toBe(1);
  await other.getByRole("button", { name: "Next window" }).click();
  await expect(
    other.getByText("Refresh the replay before issuing this command."),
  ).toBeVisible();
  await expect(page.getByText(/No confirmation received/)).toBeVisible();
  for (const tab of tabs) {
    await expect(tab.getByText("Running", { exact: true })).toBeVisible();
    await expect(tab.getByRole("button", { name: "Next window" })).toHaveCount(
      0,
    );
  }
  current = { ...replay, version: 10, cursor: 4 };
  await Promise.all(tabs.map((tab) => tab.reload()));
  for (const tab of tabs) {
    await expect(tab.getByText("4 of 12 windows complete")).toBeVisible();
    await expect(
      tab.getByRole("button", { name: "Next window" }),
    ).toBeEnabled();
  }
  expect(keys.size).toBe(2);
});

test("stop shows pending work and CT links", async ({ page }) => {
  let current = running;
  await page.route(session, (route) => route.fulfill({ json: current }));
  await page.route(session + "stop/", (route) => {
    expect(route.request().postDataJSON()).toEqual({ expected_version: 9 });
    current = {
      ...current,
      version: 10,
      state: "stopping",
      wait_reason: "Waiting for CT maintenance (training).",
      allowed_actions: [],
    };
    return route.fulfill({ json: current });
  });
  await page.goto(detail);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page
    .getByRole("alertdialog", { name: "Stop Replay session?" })
    .getByRole("button", { name: "Stop" })
    .click();
  await expect(page.getByText("Stopping", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Waiting for CT maintenance (training)."),
  ).toBeVisible();
  await expect(page.locator("time")).toContainText("UTC");
  const ct =
    "/dashboard/projects/project-diabetes/ct?episode_key=episode%2F1&tab=";
  await expect(
    page.getByRole("link", { name: "Open evidence window" }),
  ).toHaveAttribute("href", ct + "windows&id=window-3");
  const run = page.getByRole("link", { name: "Open maintenance run" });
  await expect(run).toHaveAttribute("href", ct + "runs&id=run-3");
  await page.route("**/api/projects/project-diabetes/ct/**", (route) =>
    route.fulfill({ status: 404, json: {} }),
  );
  await run.click();
  await expect(page).toHaveURL(ct + "runs&id=run-3");
  await page.goBack();
  await expect(
    page.getByText("Waiting for CT maintenance (training)."),
  ).toBeVisible();
});

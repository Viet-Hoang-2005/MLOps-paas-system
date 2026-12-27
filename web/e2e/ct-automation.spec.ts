import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { published } from "../test/fixtures/selfService";
import type {
  CandidateView,
  ConfigRevision,
  ReplayReportView,
} from "../src/features/ct/workspaceTypes";
import { expect, isLiveMode, test } from "./fixtures/auth";

const root = "/dashboard/projects/project-diabetes/ct";
const projectApi = "**/api/projects/project-diabetes";
const configs = `${projectApi}/ct/configurations/`;
const runs = "**/api/experiments/replays/";
const scenario = "scenario-1";
const session = "session-1";
const { dataset_id, champion_version_id, recipe_id } =
  published.document.bindings;
const timestamp = "2026-12-16T08:30:00Z";
const candidate = {
  id: "run-1",
  state: "awaiting_update",
  reason: "",
  candidate_version_id: "version-2",
  deployment_id: "deploy-2",
  cutover_at: null,
  approval: null,
  steps: {
    training: "succeeded",
    build: "succeeded",
    staging: "succeeded",
    gate: "succeeded",
  },
  gate: {
    status: "pass",
    reason: "gate_passed",
    metric: "average_precision",
    champion: 0.71,
    candidate: 0.78,
    delta: 0.07,
    limits: published.document.gate,
    historical: {
      champion: { primary: 0.74, recall: 0.72, brier: 0.1 },
      candidate: { primary: 0.75, recall: 0.74, brier: 0.1 },
    },
  },
  can_approve: true,
  can_reject: true,
} satisfies CandidateView;

const deployed = {
  ...candidate,
  state: "applied",
  cutover_at: timestamp,
  approval: { at: timestamp },
  steps: { ...candidate.steps, verify_runtime: "succeeded" },
  can_approve: false,
  can_reject: false,
} satisfies CandidateView;

const report = {
  report: {
    kind: "replay.report",
    schema_version: 1,
    report_id: "report-1",
    session_id: session,
    generated_at: timestamp,
    origin: "simulation",
    execution_mode: "candidate_only",
    score_source: "live_version",
    label_source: "user_supplied",
    pins: {
      policy_revision_id: published.id,
      policy_checksum: "a".repeat(64),
      scenario_checksum: "b".repeat(64),
      dataset_id: dataset_id!,
      dataset_digest: "c".repeat(64),
      version_id: champion_version_id!,
      image_digest: "sha256:" + "d".repeat(64),
      seed: 445,
      event_clock_start: timestamp,
    },
    windows: [
      {
        ordinal: 1,
        starts_at: timestamp,
        ends_at: "2026-12-16T08:40:00Z",
        samples: 500,
        labels_observed: 200,
        quality: {
          estimator: "observed",
          metric: "error_rate",
          value: 0.11,
          lower: 0.08,
          upper: 0.15,
        },
        decision: "retrain",
        reason: "label_requirements_met",
      },
    ],
    ledger: {
      verify: { quota: 600, used: 200 },
      train: { quota: 500, used: 250 },
      gate: { quota: 500, used: 310 },
    },
    cost: {
      wall_seconds: 156,
      predict_calls: 5,
      training_jobs: 1,
      vcpu_seconds: 120,
    },
    recovery: { status: "not_enough_windows", windows_to_recover: null },
    missing: ["recovery_not_measured"],
  },
  details: {
    label_clock: {
      mode: "fixed_delay",
      delay_windows_min: 0.25,
      delay_windows_max: 1,
    },
    label_units_used: 760,
    recovery_note: "recovery not measured",
    candidates: [deployed],
    windows: [
      {
        ordinal: 1,
        cbpe_error: 0.1,
        atc_error: 0.12,
        label_coverage: 0.4,
        mean_label_delay_seconds: 0,
        decisions: [
          { action: "hold", reason: "waiting_for_labels" },
          { action: "retrain", reason: "label_requirements_met" },
        ],
      },
    ],
  },
} satisfies ReplayReportView;

async function mockP4(
  page: Page,
  {
    enabled = true,
    hasSession = true,
    policyTitle = published.document.title,
  } = {},
) {
  const record = {
    id: session,
    project_id: "project-diabetes",
    scenario_id: scenario,
    run_number: 1,
    mode: "step",
    state: "running",
    version: 3,
    cursor: 3,
    total_windows: 3,
    allowed_actions: ["stop"],
    execution: { episode_key: "isolated" },
    run_id: "run-1",
  };
  let current: CandidateView = candidate;
  let finished = false;
  const revision: ConfigRevision = {
    ...published,
    document: {
      ...published.document,
      title: policyTitle,
      cutover: { mode: "manual_approval" },
    },
  };
  const draft: ConfigRevision = {
    ...revision,
    id: "draft-1",
    revision: 3,
    state: "draft",
    version: 1,
    immutable: false,
    baseline: "not_started",
  };
  const revisions = [revision];
  const docs = [
    {
      id: scenario,
      document: {
        title: "Bank Marketing · Candidate trial",
        execution_mode: "candidate_only",
      },
    },
  ];
  await page.route(`${projectApi}/ct/configuration/access/`, (route) =>
    route.fulfill({
      json: {
        datasets: true,
        revisions: true,
        baseline: true,
        replay: true,
        candidate: enabled,
      },
    }),
  );
  await page.route(`${configs}templates/`, (route) =>
    route.fulfill({ json: { templates: [] } }),
  );
  await page.route(`${configs}setup/`, (route) =>
    route.fulfill({ json: { ready: true, checks: [] } }),
  );
  await page.route("**/api/training-jobs/?**", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route(`${configs}recipes/`, (route) => {
    if (route.request().method() === "POST") {
      expect(route.request().postDataJSON()).toEqual({});
      return route.fulfill({
        status: 201,
        json: { id: recipe_id, document: {}, checksum: "a".repeat(64) },
      });
    }
    return route.fulfill({ json: { candidate_enabled: enabled, recipes: [] } });
  });
  await page.route(`${configs}drafts/`, (route) => {
    const { document, base_revision_id } = route.request().postDataJSON();
    expect(base_revision_id).toBe(revision.id);
    expect(document.bindings.recipe_id).toBe(recipe_id);
    expect(document.gate.minimum_primary_improvement).toBe(0.02);
    draft.document = document;
    revisions.unshift(draft);
    return route.fulfill({ status: 201, json: draft });
  });
  await page.route(`${projectApi}/datasets/`, (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: dataset_id,
            state: "ready",
            title: "Bank Marketing",
            rows: 1500,
            created_at: timestamp,
          },
        ],
        next_cursor: null,
      },
    }),
  );
  await page.route(configs, (route) =>
    route.fulfill({ json: { items: revisions, next_cursor: null } }),
  );
  await page.route(`${projectApi}/replay/scenarios/`, (route) => {
    if (route.request().method() === "POST") {
      const { document } = route.request().postDataJSON();
      expect(document.execution_mode).toBe("candidate_only");
      docs.push({ id: "new-scenario", document });
      return route.fulfill({ status: 201, json: { id: "new-scenario" } });
    }
    return route.fulfill({ json: docs });
  });
  await page.route(`${projectApi}/replay/scenarios/preview/`, (route) =>
    route.fulfill({
      json: { valid: true, errors: [], blocked: [], checksum: "a" },
    }),
  );
  await page.route(runs, (route) => {
    if (route.request().method() === "POST") {
      expect(route.request().postDataJSON()).toEqual({
        scenario_id: "new-scenario",
        mode: "step",
        rerun_of_session_id: null,
      });
      hasSession = true;
      record.scenario_id = "new-scenario";
      return route.fulfill({ status: 201, json: record });
    }
    return route.fulfill({
      json: {
        sessions: hasSession
          ? [
              {
                ...record,
                ...(finished
                  ? { state: "completed", allowed_actions: [] }
                  : {}),
              },
            ]
          : [],
      },
    });
  });
  await page.route(`${runs}${session}/candidate/`, (route) =>
    route.fulfill({ json: current }),
  );
  await page.route(`${runs}${session}/approve/`, (route) => {
    expect(route.request().postDataJSON()).toEqual({ run_id: candidate.id });
    current = deployed;
    finished = true;
    return route.fulfill({ json: deployed });
  });
  await page.route(`${runs}${session}/reject/`, (route) => {
    expect(route.request().postDataJSON()).toEqual({ run_id: candidate.id });
    current = {
      ...candidate,
      state: "held",
      reason: "candidate_rejected",
      can_approve: false,
      can_reject: false,
    };
    finished = true;
    return route.fulfill({ json: current });
  });
  await page.route(
    new RegExp(`/api/experiments/replays/${session}/report/(?:\\?.*)?$`),
    (route) => {
      const format = new URL(route.request().url()).searchParams.get(
        "download",
      );
      if (format === "csv")
        return route.fulfill({
          contentType: "text/csv",
          body: "section,ordinal,data_json\nreport,,{}\n",
        });
      return route.fulfill({ json: report });
    },
  );
  await page.route(
    `${projectApi}/ct/{evidence-windows,maintenance-runs}/**`,
    (route) =>
      route.fulfill({ json: { count: 0, results: [], episode_active: false } }),
  );
  return {
    finish: () => {
      finished = true;
      current = deployed;
    },
  };
}

test.skip(isLiveMode, "P4 uses deterministic API mocks and provisions no jobs");
test.beforeEach(({ mockApi }) => {
  const project = mockApi.projects.find(({ id }) => id === "project-diabetes");
  if (project) project.name = "Bank Marketing";
});

test("freezes the built-in recipe and binds the edited Gate to a policy draft", async ({
  page,
}) => {
  await mockP4(page);
  await page.goto(`${root}?tab=automation`);
  await page.getByRole("combobox", { name: "Recipe source" }).click();
  await page
    .getByRole("option", { name: "Built-in Bank Marketing (HGB)" })
    .click();
  await page.getByLabel("Minimum improvement").fill("0.02");
  await page
    .getByRole("button", { name: "Freeze recipe and save policy draft" })
    .click();
  await expect(page).toHaveURL(/&revision=draft-1$/);
  await page
    .getByRole("button", { name: "Advanced policy parameters" })
    .click();
  await expect(page.getByLabel("Minimum improvement")).toHaveValue("0.02");
});

test("maps a Workspace snapshot and displays server validation at the output field", async ({
  page,
}) => {
  await mockP4(page);
  await page.route("**/api/training-jobs/?**", (route) =>
    route.fulfill({
      json: [
        {
          id: "snapshot-1",
          status: "completed",
          model_flavor: "sklearn",
          model_version: "HGB snapshot",
          project_id: null,
          code_snapshot_uri: "s3://mock/snapshot.zip",
          entry_point: "custom_train.py",
          completed_at: timestamp,
        },
      ],
    }),
  );
  await page.route(`${configs}recipes/`, (route) => {
    if (route.request().method() === "GET") return route.fallback();
    const document = route.request().postDataJSON();
    expect(document.workspace.snapshot_id).toBe("snapshot-1");
    expect(document.workspace.entrypoint).toBe("custom_train.py");
    expect(document.outputs.model).toBe("model.json");
    return route.fulfill({
      status: 422,
      json: {
        message: "Invalid recipe",
        errors: [
          {
            code: "output_mismatch",
            path: "/outputs/model",
            message: "Model file must end with .joblib.",
          },
        ],
      },
    });
  });
  await page.goto(`${root}?tab=automation`);
  await page.getByRole("combobox", { name: "Recipe source" }).click();
  await page
    .getByRole("option", { name: "Training Workspace snapshot" })
    .click();
  await page
    .getByRole("combobox", { name: "Training Workspace snapshot" })
    .click();
  await page.getByRole("option", { name: "snapshot (sklearn)" }).click();
  await page.getByRole("button", { name: "Advanced file mappings" }).click();
  await page
    .getByRole("textbox", { name: "Model", exact: true })
    .fill("model.json");
  await page
    .getByRole("button", { name: "Freeze recipe and save policy draft" })
    .click();
  await expect(
    page.getByRole("textbox", { name: "Model", exact: true }),
  ).toHaveAccessibleDescription("Model file must end with .joblib.");
});

test("prefills the Candidate-only scenario from the published revision", async ({
  page,
}) => {
  const policyTitle = "A".repeat(80);
  await mockP4(page, { hasSession: false, policyTitle });
  await page.goto(`${root}?tab=automation`);
  await page.getByRole("link", { name: "Set up Candidate trial" }).click();
  await expect(
    page.getByRole("combobox", { name: "Execution mode" }),
  ).toHaveText("Train and evaluate Candidate");
  await expect(page.getByLabel("Scenario name")).toHaveValue(policyTitle);
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await page.getByRole("button", { name: "Save scenario" }).click();
  await page.getByTestId("automation-trial").click();
  await expect(page.getByTestId("candidate-approve")).toBeVisible();
});

test("honors Candidate entitlement on a direct link", async ({ page }) => {
  await mockP4(page, { enabled: false });
  await page.goto(`${root}?tab=automation`);
  await expect(
    page.getByText("Self-service is not enabled for this account."),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Automation" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("button", { name: "Automation" })).toHaveCount(0);
});

test("confirms the current Champion with the keyboard, deploys, and exports the report", async ({
  page,
}) => {
  await mockP4(page);
  await page.goto(`${root}?tab=replay&session=${session}`);
  const approve = page.getByTestId("candidate-approve");
  await expect(approve).toBeEnabled();
  const main = page.locator("main");
  const deployment = main.getByText("Deployment", { exact: true });
  const stage = main
    .getByRole("listitem")
    .getByText("Deployment", { exact: true });
  await expect(stage).toHaveCount(1);
  await expect(deployment).toHaveCount(2);
  await expect(main.getByText("deploy-2", { exact: true })).toBeVisible();
  await approve.press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Bank Marketing · Version v1");
  await page.keyboard.press("Escape");
  await expect(approve).toBeFocused();
  await approve.press("Enter");
  await dialog
    .getByRole("button", { name: "Approve and deploy" })
    .press("Enter");
  await expect(page.getByText("No rollback recorded")).toBeVisible();
  await expect(stage).toHaveCount(1);
  await expect(deployment).toHaveCount(2);
  await page.getByRole("link", { name: "View report" }).click();
  await expect(page.getByTestId("replay-report")).toContainText(
    "Not enough windows to measure recovery",
  );
  await expect(page.getByTestId("replay-report")).toContainText(
    "760 labels used",
  );
  for (const format of ["json", "csv"]) {
    const download = page.waitForEvent("download");
    await page.getByTestId(`report-export-${format}`).press("Enter");
    expect((await download).suggestedFilename()).toBe(
      `replay-${session}.${format}`,
    );
  }
});

test("rejects the staged Candidate without deploying it", async ({ page }) => {
  await mockP4(page);
  await page.goto(`${root}?tab=replay&session=${session}`);
  await page.getByTestId("candidate-reject").click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Bank Marketing · Version v1");
  await dialog.getByRole("button", { name: "Reject", exact: true }).click();
  await expect(page.getByTestId("candidate-approve")).toHaveCount(0);
  await expect(
    page.getByText("Candidate rejected", { exact: false }),
  ).toBeVisible();
});

for (const width of [1440, 390]) {
  for (const theme of ["light", "dark"]) {
    test(`P4 views at ${width}px in ${theme}`, async ({ page }) => {
      const { finish } = await mockP4(page);
      const language = theme === "light" ? "en" : "vi";
      await page.setViewportSize({
        width,
        height: width === 1440 ? 1000 : 844,
      });
      await page.addInitScript(
        ({ language, theme }) => {
          localStorage.setItem("mllife.language", language);
          localStorage.setItem("mllife.theme", theme);
        },
        { language, theme },
      );
      async function capture(name: string) {
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBe(width);
        if (process.env.P4_SCREENSHOTS) {
          await page.evaluate(() => document.fonts.ready);
          const viewport = page.viewportSize()!;
          const overflow = await page
            .locator("main")
            .evaluate((element) => element.scrollHeight - element.clientHeight);
          // The dashboard scrolls its main pane instead of the document.
          await page.setViewportSize({
            width,
            height: viewport.height + overflow,
          });
          await page.screenshot({
            path: resolve(
              "../data/ss-screenshots/fe-p4",
              `${name}-${width}-${theme}-${language}.png`,
            ),
            fullPage: true,
            animations: "disabled",
          });
          await page.setViewportSize(viewport);
        }
      }
      await page.goto(`${root}?tab=automation`);
      await expect(
        page.getByRole("heading", {
          name: language === "en" ? "Automation" : "Tự động hóa",
        }),
      ).toBeVisible();
      await capture("automation");
      await page.goto(`${root}?tab=replay&session=${session}`);
      await expect(page.getByTestId("candidate-approve")).toBeEnabled();
      await capture("candidate");
      finish();
      await page.goto(`${root}?tab=replay&session=${session}&view=report`);
      await expect(page.getByTestId("replay-report")).toContainText(
        language === "en"
          ? "Not enough windows to measure recovery"
          : "Chưa đủ số cửa sổ để đo mức phục hồi",
      );
      await capture("report");
    });
  }
}

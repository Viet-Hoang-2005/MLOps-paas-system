import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { newAccount, registerThroughWeb } from "./support/accounts";
import { apiFor, type Api } from "./support/api";
import { DATA_DIR, MODEL_SERVER } from "./support/env";
import {
  buildRegisterDeploy,
  createProjectThroughWeb,
  expectedScores,
} from "./support/model";
import {
  computeBaselineThroughWeb,
  createReplayThroughWeb,
  openTab,
  publishThroughWeb,
  REPLAYS,
  runReplayThroughWeb,
  uploadThroughWeb,
} from "./support/selfService";

interface Project {
  label: "A" | "B";
  id: string;
  tenant: string;
  page: Page;
  api: Api;
  buildId?: string;
  versionId?: string;
  deploymentId?: string;
  datasetId?: string;
  datasetTitle?: string;
  revisionId?: string;
  sessionId?: string;
  windowId?: string;
  baselineReady?: boolean;
  deleted?: boolean;
}

test("two self-registered accounts can run independent private Projects", async ({
  browser,
}, info) => {
  const run = randomUUID().slice(0, 12);
  const projects: Project[] = [];
  const accounts: { label: "A" | "B"; page: Page; tenant: string; api: Api }[] =
    [];
  const contexts: BrowserContext[] = [];
  try {
    await test.step("Register two accounts through Web signup", async () => {
      for (const label of ["A", "B"] as const) {
        const account = newAccount(label, run);
        const context = await browser.newContext({ locale: "en-US" });
        context.setDefaultTimeout(20_000);
        contexts.push(context);
        // Email signup runs without contacting the optional Google OAuth provider.
        await context.route("https://accounts.google.com/gsi/**", (route) =>
          route.abort(),
        );
        const page = await context.newPage();
        const tenant = await registerThroughWeb(page, account);
        accounts.push({ label, page, tenant, api: await apiFor(account) });
      }
      expect(new Set(accounts.map(({ tenant }) => tenant)).size).toBe(2);
    });

    await test.step("1. Create both Projects and upload the HGB model through Web", async () => {
      for (const account of accounts) {
        const id = await createProjectThroughWeb(
          account.page,
          `Acceptance ${account.label} ${run}`,
          account.label,
        );
        projects.push({ ...account, id });
        await expect(account.page).toHaveURL(
          new RegExp(`/dashboard/projects/${id}/overview`),
        );
      }
    });

    const [a, b] = projects;
    await test.step("Check Project and download authorization after both accounts warm their caches", async () => {
      for (const [owner, other] of [
        [a, b],
        [b, a],
      ]) {
        const path = `/api/projects/${owner.id}/`;
        const download = `${path}preview/reference-data/download/`;
        expect((await owner.api.call("GET", path)).status).toBe(200);
        expect((await owner.api.call("GET", download)).status).toBe(200);
        for (const [method, url] of [
          ["GET", path],
          ["DELETE", path],
          ["GET", download],
        ]) {
          expect(
            (await other.api.call(method, url)).status,
            `${method} ${url}`,
          ).toBe(404);
        }
        expect((await owner.api.call("GET", path)).status).toBe(200);
        const list = await other.api.call("GET", "/api/projects/");
        expect(list.status).toBe(200);
        expect(list.text).toContain(other.id);
        expect(list.text).not.toContain(owner.id);
      }
    });

    await test.step("1. Build, register and deploy both Versions through Web", async () => {
      for (const project of projects) {
        await buildRegisterDeploy(project.page, project.id, project);
        expect(project.buildId).toBeTruthy();
        expect(project.versionId).toBeTruthy();
        expect(project.deploymentId).toBeTruthy();
      }
    });

    await test.step("Check tenant-scoped build and deployment access", async () => {
      for (const [owner, other] of [
        [a, b],
        [b, a],
      ]) {
        for (const path of [
          `/api/builds/${owner.buildId}/`,
          `/api/deployments/${owner.deploymentId}/`,
          `/api/model-versions/${owner.versionId}/`,
        ]) {
          expect((await owner.api.call("GET", path)).status).toBe(200);
          expect((await other.api.call("GET", path)).status).toBe(404);
        }
        for (const path of [
          `/internal/webhooks/builds/${owner.buildId}/`,
          `/internal/webhooks/deployments/${owner.deploymentId}/`,
        ]) {
          expect((await other.api.call("POST", path, {})).status).toBe(403);
        }
      }
    });

    await test.step("1. Score the HGB fixture on both Champion routes", async () => {
      const fixture = expectedScores();
      for (const [owner, other] of [
        [a, b],
        [b, a],
      ]) {
        const url = `${MODEL_SERVER}/projects/${owner.id}/champion/predict`;
        for (const row of fixture.rows) {
          const response = await owner.api.call("POST", url, {
            features: row.features,
          });
          expect(response.status).toBe(200);
          expect(response.json).toMatchObject({
            prediction: row.label,
            positive_class_probability: expect.closeTo(
              row.positive_class_probability,
              9,
            ),
            calibration_version: fixture.calibration_version,
          });
        }
        const denied = await other.api.call("POST", url, {
          features: fixture.rows[0].features,
        });
        expect([403, 404]).toContain(denied.status);
      }
    });

    await test.step("2. Upload independent datasets through Web", async () => {
      for (const [owner, other] of [
        [a, b],
        [b, a],
      ]) {
        const access = await openTab(owner.page, owner.id, "datasets");
        if (!access.datasets) {
          info.annotations.push({
            type: "pending",
            description: `2 — L1 enrollment. The Web blocks fresh account ${owner.label} from Datasets.`,
          });
          expect(
            (await owner.api.call("GET", `/api/projects/${owner.id}/datasets/`))
              .status,
          ).toBe(403);
          continue;
        }
        const dataset = await uploadThroughWeb(
          owner.page,
          owner.id,
          owner.label,
        );
        owner.datasetId = dataset.id;
        owner.datasetTitle = dataset.title;
        const detail = `/api/projects/${owner.id}/datasets/${dataset.id}/`;
        expect((await owner.api.call("GET", detail)).status).toBe(200);
        expect((await other.api.call("GET", detail)).status).toBe(404);
        expect((await other.api.call("GET", `${detail}errors/`)).status).toBe(
          404,
        );
        expect(
          (
            await other.api.call("DELETE", detail, undefined, {
              "Idempotency-Key": randomUUID(),
            })
          ).status,
        ).toBe(404);
      }
    });

    await test.step("3. Validate and publish CT through Web", async () => {
      for (const [owner, other] of [
        [a, b],
        [b, a],
      ]) {
        const access = await openTab(owner.page, owner.id, "revisions");
        if (!access.revisions || !owner.datasetTitle) {
          info.annotations.push({
            type: "pending",
            description: `3 — L2 enrollment. Account ${owner.label} needs CT access and a ready dataset.`,
          });
          continue;
        }
        const revision = await publishThroughWeb(
          owner.page,
          owner.id,
          owner.datasetTitle,
        );
        owner.revisionId = revision;
        const detail = `/api/projects/${owner.id}/ct/configurations/${revision}/`;
        expect((await owner.api.call("GET", detail)).status).toBe(200);
        expect((await owner.api.call("GET", `${detail}export/`)).status).toBe(
          200,
        );
        expect((await other.api.call("GET", detail)).status).toBe(404);
        expect((await other.api.call("GET", `${detail}export/`)).status).toBe(
          404,
        );
        expect(
          (
            await other.api.call(
              "POST",
              `${detail}publish/`,
              { expected_version: 1 },
              { "Idempotency-Key": randomUUID() },
            )
          ).status,
        ).toBe(404);
        if (access.baseline) {
          await computeBaselineThroughWeb(owner.page, owner.id, revision);
          owner.baselineReady = true;
        }
      }
    });

    await test.step("4. Create and run a Replay through Web", async () => {
      for (const [owner, other] of [
        [a, b],
        [b, a],
      ]) {
        const access = await openTab(owner.page, owner.id, "replay");
        if (!access.replay || !owner.datasetTitle || !owner.baselineReady) {
          info.annotations.push({
            type: "pending",
            description: `4 — L9 enrollment. Account ${owner.label} needs Replay access and a ready baseline.`,
          });
          continue;
        }
        const session = await createReplayThroughWeb(
          owner.page,
          owner.id,
          owner.datasetTitle,
        );
        owner.sessionId = session.id;
        const path = `${REPLAYS}${session.id}/`;
        expect((await owner.api.call("GET", path)).status).toBe(200);
        const otherList = await other.api.call("GET", REPLAYS);
        expect([200, 403]).toContain(otherList.status);
        const denied = otherList.status === 403 ? 403 : 404;
        expect((await other.api.call("GET", path)).status).toBe(denied);
        expect(
          (
            await other.api.call(
              "POST",
              `${path}advance/`,
              { expected_version: session.version },
              { "Idempotency-Key": randomUUID() },
            )
          ).status,
        ).toBe(denied);
        expect(otherList.text).not.toContain(session.id);
        await runReplayThroughWeb(owner.page, session.id);
        const finished = await owner.api.call("GET", path);
        expect(finished.json).toMatchObject({
          state: "completed",
          cursor: 1,
          run_id: null,
        });
        owner.windowId = (finished.json as { window_id: string }).window_id;
        expect(owner.windowId).toBeTruthy();
      }
    });

    await test.step("5. View the recorded HOLD or RETRAIN decision through Web", async () => {
      for (const { api, id, label, page, windowId } of projects) {
        if (!windowId) {
          info.annotations.push({
            type: "pending",
            description: `5 — L9/L10. Account ${label} needs a completed labelled Replay.`,
          });
          continue;
        }
        const evidence = await api.call(
          "GET",
          `/api/projects/${id}/ct/evidence-windows/${windowId}/`,
        );
        expect(evidence.status).toBe(200);
        const action = (
          evidence.json as { decisions: { action: string }[] }
        ).decisions
          .at(-1)
          ?.action.toLowerCase();
        expect(["hold", "retrain"]).toContain(action);
        await page.goto(
          `/dashboard/projects/${id}/ct?tab=windows&id=${windowId}`,
        );
        await expect(
          page.getByText(action === "hold" ? "On hold" : "Retrain", {
            exact: true,
          }),
        ).toBeVisible();
      }
    });
  } finally {
    try {
      if (projects.length)
        await test.step("9. Delete Projects through Web", async () => {
          for (const project of projects) {
            try {
              await project.page.goto(
                `/dashboard/projects/${project.id}/overview`,
              );
              await project.page
                .getByRole("button", { name: /^delete project$/i })
                .click();
              const deleted = project.page.waitForResponse(
                (response) =>
                  response.request().method() === "DELETE" &&
                  new URL(response.url()).pathname ===
                    `/api/projects/${project.id}/`,
              );
              await project.page
                .getByRole("alertdialog")
                .getByRole("button", { name: /confirm/i })
                .click();
              expect((await deleted).status()).toBe(202);
              await expect
                .poll(
                  async () =>
                    (
                      await project.api.call(
                        "GET",
                        `/api/projects/${project.id}/`,
                      )
                    ).status,
                  { timeout: 90_000 },
                )
                .toBe(404);
              project.deleted = true;
            } catch (error) {
              const reason =
                error instanceof Error
                  ? error.message.split("\n")[0]
                  : "unknown error";
              expect
                .soft(false, `Project ${project.id} deletion: ${reason}`)
                .toBe(true);
            }
          }
        });
      if (projects.some(({ deleted }) => deleted))
        await test.step("9. Audit the delete cascade", async () => {
          mkdirSync(DATA_DIR, { recursive: true });
          for (const project of projects.filter(({ deleted }) => deleted)) {
            const output = resolve(DATA_DIR, `cascade-${project.id}.json`);
            const args = [
              "../scripts/acceptance/cascade_check.py",
              "--project",
              project.id,
              "--tenant",
              project.tenant,
              "--json",
              output,
            ];
            for (const id of [
              project.buildId,
              project.versionId,
              project.deploymentId,
              project.datasetId,
              project.revisionId,
              project.sessionId,
            ]) {
              if (id) args.push("--id", id);
            }
            const audit = spawnSync(
              process.env.ACCEPTANCE_PYTHON ?? "python",
              args,
              { timeout: 90_000 },
            );
            expect
              .soft(
                audit.status,
                `Cascade for ${project.id}. Exit 1 means leftovers and exit 2 means unreadable stores.`,
              )
              .toBe(0);
            if (project.deploymentId) {
              const health = await project.api.call(
                "GET",
                `${MODEL_SERVER}/projects/${project.id}/champion/health`,
              );
              expect
                .soft(
                  health.status,
                  "Deleted Champion is absent from Model Server",
                )
                .toBe(404);
            }
          }
        });
      if (accounts.length)
        await test.step("Deactivate the disposable accounts through Web", async () => {
          for (const { page, label } of accounts) {
            try {
              await page.goto("/dashboard/settings/profile");
              await page
                .getByRole("button", { name: /^delete account$/i })
                .click();
              await page
                .getByRole("alertdialog")
                .getByRole("button", { name: /^delete account$/i })
                .click();
              await expect(page).toHaveURL(/\/login/);
            } catch {
              expect
                .soft(
                  false,
                  `Account ${label} could not be deactivated through Web`,
                )
                .toBe(true);
            }
          }
        });
    } finally {
      await Promise.all([
        ...accounts.map(({ api }) => api.dispose()),
        ...contexts.map((context) => context.close()),
      ]);
    }
  }
});

const pending = [
  [
    "6. Train Candidate and run Gate",
    "L12/L13",
    "automation-trial starts training and Gate while Champion stays pinned",
  ],
  [
    "7. Deploy new Version",
    "L12/L13",
    "candidate-reject preserves Champion and candidate-approve deploys the Gate-passing Version",
  ],
  [
    "8. View and export report",
    "L12/L13",
    "replay-report and report-export-json/report-export-csv verify owner access and tenant isolation",
  ],
];

for (const [step, lane, missing] of pending) {
  test.skip(`${step} — pending ${lane} (${missing})`, () => {});
}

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
import { uploadDataset } from "./support/dataset";
import { createReplay, REPLAYS, runReplay } from "./support/replay";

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
  revisionId?: string;
  sessionId?: string;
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

    await test.step("2. Check dataset enrollment and upload when available", async () => {
      for (const project of projects) {
        project.datasetId = await uploadDataset(
          project.api,
          project.id,
          project.versionId!,
          run,
          project.label,
        );
      }
      if (!a.datasetId || !b.datasetId) {
        info.annotations.push({
          type: "pending",
          description:
            "2 — L1 datasets / FE1. Fresh signup has no dataset entitlement; FE1 uses fixture-only state.",
        });
        return;
      }
      for (const [owner, other] of [
        [a, b],
        [b, a],
      ]) {
        const path = `/api/projects/${owner.id}/datasets/${owner.datasetId}/`;
        for (const [method, suffix] of [
          ["GET", ""],
          ["GET", "errors/"],
          ["DELETE", ""],
        ]) {
          expect((await other.api.call(method, path + suffix)).status).toBe(
            404,
          );
        }
        expect(
          (
            await other.api.call(
              "GET",
              `/api/projects/${other.id}/datasets/${owner.datasetId}/`,
            )
          ).status,
        ).toBe(404);
        expect((await owner.api.call("GET", path)).status).toBe(200);
      }
      info.annotations.push({
        type: "pending",
        description:
          "2 — FE1 needs to wire the Web upload to the snapshot API.",
      });
    });

    await test.step("3. Check CT enrollment and publish when available", async () => {
      let blocked = false;
      for (const [owner, other] of [
        [a, b],
        [b, a],
      ]) {
        const path = `/api/projects/${owner.id}/ct/configurations/`;
        const template = await owner.api.call("GET", `${path}templates/b4/`);
        expect(
          (await other.api.call("GET", `${path}templates/b4/`)).status,
        ).toBe(404);
        if (
          template.status === 404 &&
          (template.json as { code?: string })?.code === "not_found"
        ) {
          blocked = true;
          continue;
        }
        expect(template.status).toBe(200);
        if (!owner.datasetId) {
          info.annotations.push({
            type: "pending",
            description:
              "3 — L1 datasets. Publishing requires a ready dataset.",
          });
          return;
        }
        const { document } = template.json as {
          document: { bindings: Record<string, string | null> };
        };
        document.bindings.champion_version_id = owner.versionId!;
        document.bindings.dataset_id = owner.datasetId;
        const made = await owner.api.call("POST", `${path}drafts/`, {
          document,
          base_revision_id: null,
        });
        expect(made.status).toBe(201);
        const revision = made.json as { id: string; version: number };
        owner.revisionId = revision.id;
        const detail = `${path}${revision.id}/`;
        const validated = await owner.api.call("POST", `${detail}validate/`, {
          expected_version: revision.version,
        });
        expect(validated.status).toBe(200);
        const valid = validated.json as { state: string; version: number };
        expect(valid.state).toBe("validated");
        const body = { expected_version: valid.version };
        const headers = { "Idempotency-Key": randomUUID() };
        const published = await owner.api.call(
          "POST",
          `${detail}publish/`,
          body,
          headers,
        );
        expect(published.status).toBe(200);
        expect(published.json).toMatchObject({
          id: revision.id,
          state: "published",
        });
        expect(
          (await owner.api.call("POST", `${detail}publish/`, body, headers))
            .json,
        ).toEqual(published.json);
        expect((await owner.api.call("GET", `${detail}export/`)).status).toBe(
          200,
        );
        expect((await other.api.call("GET", `${detail}export/`)).status).toBe(
          404,
        );
        expect(
          (await other.api.call("POST", `${detail}publish/`, body, headers))
            .status,
        ).toBe(404);
        expect(
          (
            await other.api.call(
              "GET",
              `/api/projects/${other.id}/ct/configurations/${revision.id}/`,
            )
          ).status,
        ).toBe(404);
      }
      info.annotations.push({
        type: "pending",
        description: blocked
          ? "3 — L2 configuration / FE1. The CT cohort hides the API from fresh accounts."
          : "3 — FE1 needs to wire the Web draft and publish actions to the revision API.",
      });
    });
    await test.step("4. Check Replay enrollment and run a record-only session when available", async () => {
      let pending =
        "FE Replay needs to expose the scenario and session workflow.";
      const sessions = [];
      for (const project of projects) {
        const list = await project.api.call("GET", REPLAYS);
        if (list.status === 403) {
          pending =
            "L9 Replay requires a scoped entitlement that fresh signup does not receive.";
          continue;
        }
        expect(list.status).toBe(200);
        if (!project.datasetId || !project.revisionId) {
          pending =
            "L1/L2 prerequisites are pending. Replay needs a ready dataset and a published revision.";
          continue;
        }
        const session = await createReplay(
          project.api,
          project.id,
          project.revisionId,
          project.datasetId,
          project.versionId!,
        );
        project.sessionId = session.id;
        sessions.push({ project, session });
      }
      for (const { project, session } of sessions) {
        const other = project.id === a.id ? b : a;
        const path = `${REPLAYS}${session.id}/`;
        expect((await project.api.call("GET", path)).status).toBe(200);
        const otherList = await other.api.call("GET", REPLAYS);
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
        await runReplay(project.api, session);
      }
      info.annotations.push({ type: "pending", description: `4 — ${pending}` });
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
    "5. Observe HOLD or RETRAIN",
    "L10 feedback / FE Replay",
    "A labelled scenario with a deterministic decision and a browser view",
  ],
  [
    "6. Train Candidate and run Gate",
    "P4 training and Gate",
    "Candidate training and gate result",
  ],
  [
    "7. Deploy new Version",
    "P4 cutover",
    "Approved replacement serving Version",
  ],
  [
    "8. View and export report",
    "P3/P5 reporting",
    "Report, export and cross-tenant access checks",
  ],
];

for (const [step, lane, missing] of pending) {
  test.skip(`${step} — pending ${lane} (${missing})`, () => {});
}

import { expect, isLiveMode, test } from "./fixtures/auth";
import { results, run } from "../test/fixtures/resilience";

const shots = process.env.RESILIENCE_SHOT_DIR;
const list = "/dashboard/experiments?section=resilience";
const sizes = {
  "1440": { width: 1440, height: 900 },
  "390": { width: 390, height: 844 },
};

test.skip(isLiveMode, "Uses deterministic resilience responses");

test.beforeEach(async ({ page }) => {
  await page.route("**/api/experiments/benchmarks/", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route("**/api/experiments/resilience/", (route) =>
    route.fulfill({ json: results }),
  );
  await page.route("**/api/experiments/resilience/" + run.id + "/", (route) =>
    route.fulfill({ json: run }),
  );
});

for (const language of ["en", "vi"] as const) {
  for (const theme of ["light", "dark"] as const) {
    for (const [size, viewport] of Object.entries(sizes)) {
      test(`list and detail ${language} ${theme} ${size}`, async ({ page }) => {
        await page.addInitScript(
          ([l, t]) => {
            localStorage.setItem("mllife.language", l);
            localStorage.setItem("mllife.theme", t);
          },
          [language, theme],
        );
        await page.setViewportSize(viewport);
        await page.goto(list);
        const runLink = page
          .getByRole("row")
          .filter({ has: page.getByTitle(run.id) })
          .getByRole("link", { name: new RegExp(run.variant) });
        await expect(runLink).toBeVisible();
        if (shots)
          await page.screenshot({
            path: `${shots}/list-${language}-${theme}-${size}.png`,
            fullPage: true,
          });
        await runLink.click();
        await expect(
          page.getByRole("link", { name: /Grafana/ }),
        ).toHaveAttribute(
          "href",
          /\/d\/ct-resilience\/ct-resilience\?from=\d+&to=\d+/,
        );
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
        ).toBe(true);
        if (shots)
          await page.screenshot({
            path: `${shots}/detail-${language}-${theme}-${size}.png`,
            fullPage: true,
          });
      });
    }
  }
}

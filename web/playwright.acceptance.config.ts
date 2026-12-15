import { defineConfig, devices } from "@playwright/test";
import { resolve } from "node:path";

const output = resolve(process.env.ACCEPTANCE_OUTPUT ?? "../data/acceptance");

export default defineConfig({
  testDir: "./acceptance",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45 * 60_000,
  expect: { timeout: 20_000 },
  reporter: [
    ["list"],
    ["json", { outputFile: resolve(output, "playwright.json") }],
  ],
  outputDir: resolve(output, "artifacts"),
  webServer: {
    command:
      "node node_modules/vite/bin/vite.js --host localhost --port 5173 --strictPort",
    url: "http://localhost:5173",
  },
  use: {
    baseURL: "http://localhost:5173",
    locale: "en-US",
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});

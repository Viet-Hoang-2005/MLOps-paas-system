import { randomBytes } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { readRegistrationOtp } from "./otp";

export interface Account {
  label: "A" | "B";
  email: string;
  password: string;
  fullName: string;
}

export function newAccount(label: "A" | "B", runId: string): Account {
  return {
    label,
    email: `acceptance-${label.toLowerCase()}-${runId}@example.test`,
    password: `Acc-${randomBytes(9).toString("base64url")}1!`,
    fullName: `Acceptance ${label}`,
  };
}

// Self-registration through the sign-up pages only: email, OTP, profile.
export async function registerThroughWeb(
  page: Page,
  account: Account,
): Promise<string> {
  await page.goto("/signup");
  await page.locator("#input-signup-email").fill(account.email);
  const [requested] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/api/auth/register/request-otp/",
    ),
    page.locator("#btn-signup").click(),
  ]);
  expect(
    requested.ok(),
    `Registration OTP request returned HTTP ${requested.status()}`,
  ).toBe(true);
  await expect(
    page.getByRole("heading", { name: /verify your email/i }),
  ).toBeVisible();
  const otp = readRegistrationOtp(account.email);
  await page.locator("input[inputmode=numeric]").first().click();
  await page.keyboard.type(otp, { delay: 30 });
  await page.locator("#input-fullname").fill(account.fullName);
  await page.locator("#input-new-password").fill(account.password);
  await page.locator("#input-confirm-password").fill(account.password);
  const created = page.waitForResponse((r) =>
    r.url().includes("/auth/register/complete/"),
  );
  await page.locator("#btn-create-account").click();
  const body = (await (await created).json()) as { tenant_id?: string };
  await expect(page).toHaveURL(/\/dashboard/);
  if (!body.tenant_id) throw new Error("Registration returned no tenant_id");
  return body.tenant_id;
}

import { screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "test/renderWithProviders";
import { beforeEach, expect, it, vi } from "vitest";
import * as api from "@/features/settings/api/profileApi";
import type { UserProfile } from "@/features/settings/types";
import ProfileSettingPage from "./ProfileSettingPage";

vi.mock("@/features/settings/api/profileApi", async (original) => ({
  ...(await original<typeof import("@/features/settings/api/profileApi")>()),
  getProfile: vi.fn(),
  updateProjectEmails: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(api.getProfile).mockResolvedValue({
    email: "owner@example.test",
    project_emails_enabled: true,
  } as UserProfile);
});

const option = (name: string) => screen.findByRole("tab", { name });

it("turns project status emails off", async () => {
  vi.mocked(api.updateProjectEmails).mockResolvedValue({ message: "ok" });
  const { user } = renderWithProviders(<ProfileSettingPage />, {
    initialEntries: ["/dashboard/settings?tab=preferences"],
  });
  await waitFor(async () =>
    expect(await option("On")).toHaveAttribute("aria-selected", "true"),
  );
  await user.click(await option("Off"));
  expect(vi.mocked(api.updateProjectEmails).mock.calls[0][0]).toBe(false);
  await waitFor(async () =>
    expect(await option("Off")).toHaveAttribute("aria-selected", "true"),
  );
});

it("keeps the current choice when saving fails", async () => {
  vi.mocked(api.updateProjectEmails).mockRejectedValue(new Error("offline"));
  const { user } = renderWithProviders(<ProfileSettingPage />, {
    initialEntries: ["/dashboard/settings?tab=preferences"],
  });
  await waitFor(async () => expect(await option("Off")).toBeEnabled());
  await user.click(await option("Off"));
  await waitFor(async () => expect(await option("Off")).toBeEnabled());
  expect(await option("On")).toHaveAttribute("aria-selected", "true");
});

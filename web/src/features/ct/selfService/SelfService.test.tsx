import { screen, fireEvent, act } from "@testing-library/react";
import { webcrypto } from "node:crypto";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { mapping, published, type Workspace } from "./fixtures";
import { Route, Routes } from "react-router-dom";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import ContinuousTrainingPage from "@/features/ct/pages/ContinuousTrainingPage";
import { getProfile } from "@/features/settings/api/profileApi";

vi.mock("@/features/settings/api/profileApi", () => ({ getProfile: vi.fn() }));
vi.mock("@/features/projects/components/ProjectPageSelect", () => ({
  ProjectPageSelect: () => null,
}));
beforeEach(() => {
  vi.stubEnv("VITE_CT_FIXTURE_TENANT", "pilot");
  vi.mocked(getProfile).mockResolvedValue({ tenant_id: "pilot" } as Awaited<
    ReturnType<typeof getProfile>
  >);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
function open(tab: string, language: "en" | "vi" = "en") {
  return renderWithProviders(
    <Routes>
      <Route path="/:modelId/ct" element={<ContinuousTrainingPage />} />
    </Routes>,
    { initialEntries: ["/test/ct?tab=" + tab], language },
  );
}
const button = (name: string) => screen.getByRole("button", { name });
it("gates deep links and hides the fixture tabs outside the cohort", async () => {
  vi.stubEnv("VITE_CT_FIXTURE_TENANT", "other");
  open("datasets");
  expect(
    await screen.findByText(/not enabled for this account/i),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "Datasets" })).toBeNull();
});
it("opens the upload wizard by keyboard and guards referenced snapshots", async () => {
  const { user } = open("datasets");
  const start = await screen.findByRole(
    "button",
    { name: "Upload CSV" },
    { timeout: 5000 },
  );
  expect(button("Delete")).toBeDisabled();
  start.focus();
  await user.keyboard("{Enter}");
  await user.upload(
    screen.getByLabelText("Data file"),
    new File(["age,job,y\n33,admin,yes"], "data.csv", { type: "text/csv" }),
  );
  expect(await screen.findByRole("button", { name: "Preview" })).toBeDisabled();
});
it("uses Vietnamese copy", async () => {
  open("datasets", "vi");
  expect(
    await screen.findByRole("button", { name: "Tải CSV lên" }),
  ).toBeVisible();
});
it("round trips a draft and shares field errors with JSON before publishing", async () => {
  const { user } = open("revisions");
  await user.click(await screen.findByRole("button", { name: "New B4 draft" }));
  const size = screen.getByLabelText("Rows per window");
  fireEvent.change(size, { target: { value: "10" } });
  await user.click(button("Validate"));
  expect(size).toHaveAttribute("aria-invalid", "true");
  await user.click(button("JSON"));
  expect(screen.getByText(/\/window\/size_rows/)).toBeVisible();
  const editor = screen.getByLabelText<HTMLTextAreaElement>("Policy JSON");
  const doc = JSON.parse(editor.value);
  expect(doc.window.size_rows).toBe(10);
  doc.window.size_rows = 600;
  fireEvent.change(editor, { target: { value: JSON.stringify(doc) } });
  await user.click(button("Form"));
  expect(screen.getByLabelText("Rows per window")).toHaveValue(600);
  await user.click(button("Validate"));
  await user.click(button("Publish"));
  expect(screen.getByLabelText("Rows per window")).toBeDisabled();
  await user.click(button("Compare revisions"));
  expect(screen.getByText("/window/size_rows")).toBeVisible();
});
it("joins a label file by ID and retries a failed upload", async () => {
  vi.stubGlobal("crypto", webcrypto);
  const { user } = open("datasets");
  await user.click(await screen.findByRole("button", { name: "Upload CSV" }));
  const features = mapping.columns.features.order;
  const csv = [
    "id," + features.join(","),
    ...[1, 2].map((id) => [id, ...features.map(() => 1)].join(",")),
  ].join("\n");
  for (const label of ["bad", "no"]) {
    await user.upload(
      screen.getByLabelText("Data file"),
      new File([csv], "batch.csv", { type: "text/csv" }),
    );
    await user.upload(
      await screen.findByLabelText(/Separate label file/),
      new File(["id,y\n2,yes\n1," + label], "labels.csv", { type: "text/csv" }),
    );
    await screen.findByText("ID in label file");
    await user.click(button("Preview"));
    expect(screen.getByText(/Deterministic split/)).toBeVisible();
    await user.click(button("Upload and validate"));
    expect(await screen.findByRole("progressbar")).toBeVisible();
    if (label === "bad") {
      expect(
        await screen.findByText(/Row 2.*matching ID/, {}, { timeout: 3000 }),
      ).toBeVisible();
      await user.click(button("Retry"));
    }
  }
  expect(
    await screen.findByText(/2 rows · 1 positive/, {}, { timeout: 3000 }),
  ).toBeVisible();
  expect(screen.getAllByText("Ready")).toHaveLength(2);
});
it("keeps a stale draft and offers to reload after a publish conflict", async () => {
  const { queryClient, user } = open("revisions");
  await user.click(await screen.findByRole("button", { name: "New B4 draft" }));
  await user.click(button("Validate"));
  act(() => {
    queryClient.setQueryData<Workspace>(
      ctQueryKeys.selfService("test", "pilot"),
      (old) =>
        old && {
          ...old,
          revisions: old.revisions.map((r) => ({
            ...r,
            version: r.version + 1,
          })),
        },
    );
  });
  await user.click(button("Publish"));
  expect(await screen.findByText(/changed elsewhere/)).toBeVisible();
  expect(button("Publish")).toBeDisabled();
  await user.click(button("Reload latest"));
  expect(button("Publish")).toBeEnabled();
});
it("exports a portable v1 document and clears imported resource IDs", async () => {
  const { user } = open("revisions");
  const link = await screen.findByRole("link", { name: "Export JSON" });
  const value = JSON.parse(
    decodeURIComponent(link.getAttribute("href")!.split(",")[1]),
  );
  expect(value.schema_version).toBe(1);
  expect(Object.values(value.bindings)).toEqual([null, null, null]);
  await user.click(button("Import JSON"));
  fireEvent.change(screen.getByLabelText(/Paste exported/), {
    target: { value: JSON.stringify(published.document) },
  });
  await user.click(button("Remap project resources"));
  await user.click(button("Validate"));
  expect(screen.getByText(/\/bindings\/dataset_id/)).toBeVisible();
  expect(button("Publish")).toBeDisabled();
});
it("distinguishes denied access from a failed profile request", async () => {
  vi.mocked(getProfile).mockRejectedValueOnce({
    isAxiosError: true,
    response: { status: 403 },
  });
  const { unmount } = open("revisions");
  expect(await screen.findByText(/don’t have permission/)).toBeVisible();
  unmount();
  vi.mocked(getProfile).mockRejectedValueOnce(new Error());
  open("datasets");
  expect(await screen.findByText(/Couldn’t check account/)).toBeVisible();
});

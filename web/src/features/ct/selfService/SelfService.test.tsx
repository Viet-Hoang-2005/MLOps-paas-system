import { fireEvent, screen, within } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import { published } from "test/fixtures/selfService";
import ContinuousTrainingPage from "@/features/ct/pages/ContinuousTrainingPage";
import type { DatasetView } from "./types";

const { get, put, post, remove } = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  post: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("@/shared/api/client", () => ({
  apiClient: { get, put, post, delete: remove },
}));
vi.mock("@/features/projects/components/ProjectPageSelect", () => ({
  ProjectPageSelect: () => null,
}));

const access = {
  datasets: true,
  revisions: true,
  replay: true,
  research: false,
  baseline: true,
};
const draft = { ...published, state: "draft", immutable: false, version: 2 };
const dataset: DatasetView = {
  id: published.document.bindings.dataset_id!,
  project_id: "test",
  version: 3,
  state: "ready",
  title: "January data",
  file_name: "january.csv",
  size_bytes: 3000,
  sha256: "a".repeat(64),
  rows: 200,
  positive_rows: 20,
  snapshot_digest: "b".repeat(64),
  error_summary: [],
  upload: null,
  expires_at: null,
  referenced_by: 1,
  created_at: "2026-12-15T00:00:00Z",
};
const session = {
  id: "run",
  project_id: "test",
  scenario_id: "scenario",
  run_number: 1,
  mode: "step",
  state: "ready",
  version: 1,
  cursor: 0,
  total_windows: 3,
  execution: { episode_key: "isolated" },
  allowed_actions: ["advance", "stop"],
};

beforeEach(() => {
  for (const mock of [get, put, post, remove]) mock.mockReset();
  get.mockImplementation((url: string) => {
    if (url.endsWith("/configuration/access/")) return { data: access };
    if (url.endsWith("/datasets/"))
      return { data: { items: [dataset], next_cursor: null } };
    if (url.endsWith("/configurations/"))
      return { data: { items: [draft], next_cursor: null } };
    if (url.endsWith("/versions/"))
      return {
        data: { results: [{ id: "version", version: "1" }], next: null },
      };
    if (url.endsWith("/schema/version/"))
      return { data: { properties: { age: { type: "integer" } } } };
    if (url.endsWith("/replay/scenarios/"))
      return { data: [{ id: "scenario", document: { title: "Scenario A" } }] };
    if (url.endsWith("/replays/")) return { data: { sessions: [session] } };
    if (
      url.endsWith("/evidence-windows/") ||
      url.endsWith("/maintenance-runs/")
    )
      return { data: { count: 0, results: [], episode_active: false } };
    throw new Error(url);
  });
});

function open(tab: string, language: "en" | "vi" = "en") {
  return renderWithProviders(
    <Routes>
      <Route path="/:modelId/ct" element={<ContinuousTrainingPage />} />
    </Routes>,
    { initialEntries: ["/test/ct?tab=" + tab], language },
  );
}

it("gates deep links and hides both configuration tabs without entitlement or a research catalog", async () => {
  get.mockResolvedValueOnce({
    data: { ...access, datasets: false, revisions: false },
  });
  open("datasets");
  expect(
    await screen.findByText(/not enabled for this account/i),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "Datasets" })).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Research configuration" }),
  ).toBeNull();
  expect(get).toHaveBeenCalledTimes(1);
});

it("uses a localized chooser and guards referenced snapshots", async () => {
  const { user } = open("datasets", "vi");
  expect(
    await screen.findByRole("button", { name: "Xóa" }, { timeout: 5000 }),
  ).toBeDisabled();
  const start = screen.getByRole("button", { name: "Tải CSV lên" });
  start.focus();
  await user.keyboard("{Enter}");
  await user.click(await screen.findByRole("combobox"));
  await user.click(await screen.findByRole("option", { name: "1" }));
  expect(
    await screen.findByRole("button", { name: /Chọn tệp CSV/ }),
  ).toBeVisible();
});

it("uses server validation pointers in both form and JSON modes", async () => {
  post.mockResolvedValueOnce({
    data: {
      valid: false,
      errors: [
        {
          path: "/document/window/size_rows",
          code: "invalid_value",
          message: "Server row limit",
        },
      ],
      warnings: [],
      blocked: [],
      unbound: [],
      checksum: null,
    },
  });
  const { user } = open("revisions");
  const size = await screen.findByLabelText("Rows per window");
  fireEvent.change(size, { target: { value: "10" } });
  await user.click(screen.getByRole("button", { name: "Validate" }));
  expect(
    await screen.findByText("/document/window/size_rows · Server row limit"),
  ).toBeVisible();
  expect(size).toHaveAttribute("aria-invalid", "true");
  expect(put).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "JSON" }));
  expect(screen.getByLabelText("Policy JSON")).toBeVisible();
  expect(
    screen.getByText("/document/window/size_rows · Server row limit"),
  ).toBeVisible();
});

it("keeps local edits after an expected_version conflict until explicitly reloaded", async () => {
  put.mockRejectedValueOnce({
    isAxiosError: true,
    response: { status: 409, data: { code: "version_conflict" } },
  });
  const { user } = open("revisions");
  const size = await screen.findByLabelText("Rows per window");
  fireEvent.change(size, { target: { value: "900" } });
  await user.click(screen.getByRole("button", { name: "Save draft" }));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent(/changed elsewhere/i);
  expect(size).toHaveValue(900);
  expect(screen.getByRole("button", { name: "Validate" })).toBeDisabled();
  expect(put.mock.calls[0][1]).toMatchObject({ expected_version: 2 });
  get.mockResolvedValueOnce({ data: { ...draft, version: 3 } });
  await user.click(
    within(alert).getByRole("button", { name: "Reload latest" }),
  );
  expect(await screen.findByDisplayValue("500")).toBeVisible();
});

it("renders the active Replay and sends a versioned Step command", async () => {
  post.mockResolvedValue({
    data: {
      ...session,
      version: 2,
      state: "running",
      allowed_actions: ["pause", "stop"],
    },
  });
  const { user } = open("replay");
  const step = await screen.findByRole("button", { name: /^Step$/ });
  expect(screen.getByRole("progressbar")).toHaveAttribute("max", "3");
  step.focus();
  await user.keyboard("{Enter}");
  expect(post).toHaveBeenCalledWith(
    expect.stringMatching(/\/replays\/run\/advance\/$/),
    { expected_version: 1 },
    { headers: { "Idempotency-Key": "run-1-advance" } },
  );
});

it("keeps an incomplete Replay preview blocked and uses the project scenario endpoint", async () => {
  const original = get.getMockImplementation()!;
  get.mockImplementation((url: string) =>
    url.endsWith("/configurations/")
      ? { data: { items: [published], next_cursor: null } }
      : original(url),
  );
  post.mockResolvedValue({
    data: {
      valid: true,
      errors: [],
      blocked: [{ feature: "replay", missing: ["baseline_computed"] }],
      windows: { count: 3, full: 2, partial_rows: 50 },
      predictions: 1050,
      label_quota: null,
      estimate: { wall_seconds: 180, vcpu_seconds: 0 },
      checksum: null,
      event_range: null,
    },
  });
  const { user } = open("replay");
  await user.click(
    await screen.findByRole(
      "button",
      { name: "New scenario" },
      { timeout: 5000 },
    ),
  );
  await user.type(screen.getByLabelText("Scenario name"), "January");
  await user.click(screen.getByRole("combobox", { name: "Dataset snapshots" }));
  await user.click(screen.getByRole("option", { name: "January data" }));
  await user.click(screen.getByRole("combobox", { name: "Revision history" }));
  await user.click(screen.getByRole("option", { name: /Bank Marketing/ }));
  await user.click(screen.getByRole("button", { name: "Preview" }));
  expect(await screen.findByText(/baseline_computed/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Save scenario" })).toBeDisabled();
  expect(post).toHaveBeenCalledWith(
    expect.stringMatching(/\/projects\/test\/replay\/scenarios\/preview\/$/),
    expect.objectContaining({
      document: expect.objectContaining({
        isolation: "isolated",
        execution_mode: "record_only",
      }),
    }),
  );
});

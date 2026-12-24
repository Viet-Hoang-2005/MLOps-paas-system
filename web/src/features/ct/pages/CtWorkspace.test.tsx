import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import { published } from "test/fixtures/selfService";
import ContinuousTrainingPage from "@/features/ct/pages/ContinuousTrainingPage";
import CtConfigurePage from "@/features/ct/pages/CtConfigurePage";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import { ctWorkspaceApi } from "@/features/ct/api/ctWorkspaceApi";
import type { DatasetView } from "@/features/ct/workspaceTypes";

const { get, put, post, remove } = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  post: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("react-router-dom", async (original) => ({
  ...(await original<typeof import("react-router-dom")>()),
  useBlocker: () => ({ state: "unblocked" }),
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
  candidate: true,
  live_ct: true,
  automatic_cutover: false,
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
    if (url.endsWith("/configurations/setup/"))
      return {
        data: {
          version: { id: "version", version: "1", flavor: "sklearn" },
          is_champion: true,
          ready: true,
          checks: [
            {
              key: "champion_serving",
              passed: true,
              detail: "Version 1 is serving",
              action: null,
            },
            {
              key: "input_schema",
              passed: true,
              detail: "Schema declared",
              action: null,
            },
          ],
        },
      };
    if (url.endsWith("/recipes/"))
      return { data: { candidate_enabled: false, items: [] } };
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
      <Route
        path="/dashboard/projects/:modelId/ct"
        element={<ContinuousTrainingPage />}
      />
      <Route
        path="/dashboard/projects/:modelId/ct/configure"
        element={<CtConfigurePage />}
      />
    </Routes>,
    { initialEntries: ["/dashboard/projects/test/ct?tab=" + tab], language },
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

it("reuses the data upload when replacing a separate label file", async () => {
  const frozen = {
    ...dataset,
    state: "validating" as const,
    expires_at: "2026-12-16T00:00:00Z",
  };
  const upload = vi
    .spyOn(ctWorkspaceApi, "upload")
    .mockResolvedValueOnce(frozen)
    .mockRejectedValueOnce(new Error("Label upload interrupted"))
    .mockResolvedValueOnce(frozen)
    .mockResolvedValueOnce({ ...frozen, id: "labels" });
  try {
    put.mockResolvedValue({ data: frozen });
    const { user } = open("datasets");
    await user.click(
      await screen.findByRole(
        "button",
        { name: "Upload CSV" },
        { timeout: 5000 },
      ),
    );
    const pick = async (name: string, value: string) => {
      await user.click(await screen.findByRole("combobox", { name }));
      await user.click(await screen.findByRole("option", { name: value }));
    };
    await pick("Champion Version", "1");
    await screen.findByText("Data file");
    await user.upload(
      document.querySelectorAll<HTMLInputElement>('input[type="file"]')[0],
      new File(["id,age\na,30\nb,40"], "data.csv", { type: "text/csv" }),
    );
    for (const name of ["labels.csv", "labels-replacement.csv"]) {
      await screen.findByRole("button", {
        name: /Separate label file|labels.csv/,
      });
      await user.upload(
        document.querySelectorAll<HTMLInputElement>('input[type="file"]')[1],
        new File(["id,label\na,1\nb,0"], name, { type: "text/csv" }),
      );
      await screen.findByText(name);
      await pick("Sample ID", "id");
      await pick("Label column", "label");
      await user.click(
        within(screen.getByRole("dialog")).getByRole("button", {
          name: "Preview",
        }),
      );
      await user.click(
        screen.getByRole("button", { name: "Upload and validate" }),
      );
      if (name === "labels.csv") {
        await screen.findByText("Label upload interrupted");
        await user.click(
          within(screen.getByRole("dialog")).getByRole("button", {
            name: "Back",
          }),
        );
      }
    }
    const keys = upload.mock.calls.map(([, , , key]) => key);
    expect(keys).toHaveLength(4);
    expect(keys[2]).toBe(keys[0]);
    expect(keys[3]).not.toBe(keys[1]);
  } finally {
    upload.mockRestore();
  }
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
  await user.click(screen.getByRole("tab", { name: "JSON" }));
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
  expect(
    screen.getByRole("progressbar", { name: "Replay progress" }),
  ).toHaveAttribute("aria-valuemax", "3");
  step.focus();
  await user.keyboard("{Enter}");
  expect(post).toHaveBeenCalledWith(
    expect.stringMatching(/\/replays\/run\/advance\/$/),
    { expected_version: 1 },
    { headers: { "Idempotency-Key": "run-1-advance" } },
  );
});

it("refreshes the evidence after Replay finishes and explains unexpected window states", async () => {
  const original = get.getMockImplementation()!;
  let windows = [{ id: "w1", ordinal: 1, status: "collecting", drift: {} }];
  get.mockImplementation((url: string) =>
    url.endsWith("/evidence-windows/")
      ? {
          data: {
            count: windows.length,
            results: windows,
            episode_active: false,
          },
        }
      : original(url),
  );
  const { queryClient } = open("replay");
  expect(
    await screen.findByText("Collecting", {}, { timeout: 5000 }),
  ).toBeVisible();

  windows = [
    "collecting",
    "sealed",
    "awaiting_labels",
    "decided",
    "invalid",
    "ready",
  ].map((status, index) => ({
    id: "w" + index,
    ordinal: index + 1,
    status,
    drift: {},
  }));
  act(() => {
    queryClient.setQueryData(ctQueryKeys.replaySessions("test"), [
      { ...session, cursor: 3, state: "completed", allowed_actions: [] },
    ]);
  });

  expect(await screen.findByText("Unknown status (ready)")).toBeVisible();
  for (const label of [
    "Collecting",
    "Sealed",
    "Awaiting labels",
    "Decided",
    "Invalid",
  ]) {
    expect(screen.getByText(label)).toBeVisible();
  }
  expect(
    screen.getByRole("progressbar", { name: "Replay progress" }),
  ).toHaveAttribute("aria-valuenow", "3");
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
  await user.click(screen.getByRole("option", { name: /January data/ }));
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
        // Step mode gives a person ten minutes per window before label requests lapse.
        pace: { mode: "step", window_wall_seconds: 600 },
        event_clock: {
          start_at: "2026-12-14T23:56:40.000Z",
          seconds_per_sample: 1,
        },
        limits: expect.objectContaining({
          max_rows: 200,
          max_predictions: 200,
        }),
      }),
    }),
  );
});

it("does not mark Setup ready and blocks advancing to Datasets when Champion lacks input_schema despite old datasets", async () => {
  const original = get.getMockImplementation()!;
  get.mockImplementation((url: string) =>
    url.endsWith("/configurations/setup/")
      ? {
          data: {
            version: { id: "v2", version: "2", flavor: "sklearn" },
            is_champion: true,
            ready: false,
            checks: [
              {
                key: "champion_serving",
                passed: true,
                detail: "Version 2 is serving",
                action: null,
              },
              {
                key: "input_schema",
                passed: false,
                detail: "Missing input schema",
                action: "versions",
              },
            ],
          },
        }
      : original(url),
  );

  open("setup");
  await waitFor(() => {
    expect(screen.getByText("Missing input schema")).toBeVisible();
  });
  expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
});

it("hides unauthorized workflow steps for partial CT entitlements and blocks direct URLs", async () => {
  const original = get.getMockImplementation()!;
  get.mockImplementation((url: string) =>
    url.endsWith("/configuration/access/")
      ? {
          data: {
            datasets: true,
            revisions: false,
            replay: false,
            research: false,
            baseline: false,
          },
        }
      : original(url),
  );

  open("setup");
  await waitFor(() => {
    expect(screen.getByText("Version 1 is serving")).toBeVisible();
  });
  expect(screen.getByRole("button", { name: "Datasets" })).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Policy & baseline" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: "Replay" })).toBeNull();
});

it("enables Finish on Policy & baseline without configuring a recipe/automation step", async () => {
  const original = get.getMockImplementation()!;
  get.mockImplementation((url: string) => {
    if (url.endsWith("/recipes/")) {
      return { data: { candidate_enabled: true, items: [] } };
    }
    if (url.endsWith("/configurations/")) {
      return { data: { items: [published], next_cursor: null } };
    }
    return original(url);
  });

  open("revisions");
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "Finish" })).toBeEnabled();
  });
  expect(screen.queryByRole("button", { name: "Replay" })).toBeNull();
});

it("opens Live automation with Replay disabled by the service plan", async () => {
  const original = get.getMockImplementation()!;
  get.mockImplementation((url: string) => {
    if (url.endsWith("/configuration/access/"))
      return {
        data: { ...access, replay: false, live_ct: true, candidate: true },
      };
    if (url.endsWith("/recipes/"))
      return { data: { candidate_enabled: true, recipes: [] } };
    if (url.endsWith("/configurations/"))
      return {
        data: {
          items: [
            { ...published, document: { ...published.document, mode: "live" } },
          ],
          next_cursor: null,
        },
      };
    return original(url);
  });

  open("automation");
  expect(
    await screen.findByRole("combobox", { name: "Published policy revision" }),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "Replay" })).toBeNull();
});

it("confirms before leaving New scenario with unsaved changes", async () => {
  const original = get.getMockImplementation()!;
  get.mockImplementation((url: string) =>
    url.endsWith("/configurations/")
      ? { data: { items: [published], next_cursor: null } }
      : original(url),
  );
  const { user } = open("replay");
  await user.click(
    await screen.findByRole(
      "button",
      { name: "New scenario" },
      { timeout: 5000 },
    ),
  );
  const nameInput = screen.getByLabelText("Scenario name");
  await user.type(nameInput, "Unsaved draft");
  await user.click(screen.getByRole("button", { name: "Back to Replay" }));
  const dialog = await screen.findByRole("alertdialog");
  expect(dialog).toHaveTextContent(/Unsaved changes/);
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(nameInput).toHaveValue("Unsaved draft");
  await user.click(screen.getByRole("button", { name: "Back to Replay" }));
  const confirmDialog = await screen.findByRole("alertdialog");
  await user.click(
    within(confirmDialog).getByRole("button", { name: "Leave" }),
  );
  expect(screen.queryByLabelText("Scenario name")).toBeNull();
});

import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import { ctQueryKeys } from "@/features/ct/queryKeys";
import type { CtConfiguration } from "@/features/ct/types";
import ContinuousTrainingPage from "./ContinuousTrainingPage";
import CtConfigurePage from "./CtConfigurePage";

vi.mock("@/features/projects/components/ProjectPageSelect", () => ({
  ProjectPageSelect: () => null,
}));
const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("@/shared/api/client", () => ({
  apiClient: {
    get: (url: string, options: unknown) =>
      url.endsWith("/configuration/access/")
        ? Promise.resolve({ data: { research: true } })
        : get(url, options),
    put,
  },
}));

const endpoint = expect.stringMatching(
  /\/projects\/project\/ct\/configuration\/$/,
);
const pair = { snapshot_id: "snapshot", recipe_id: "recipe" };
const choice = {
  bundle_id: "bundle",
  lock_id: "lock",
  model: "diabetes-logreg",
  calibration_version: "calibration-1",
  threshold: 0.5,
  pilot: {
    window_size: 512,
    audit_k: 3,
    m1: 96,
    m2: 128,
    min_positive_labels: 1,
    delta_keep: 0.02,
    delta_harm: 0.06,
    tau_disagree: 0.05,
    train_rows: 200,
    gate_rows: 300,
    pool_percent: { verify: 60, train: 20, gate: 20 },
  },
  automation: pair,
};
const initial: CtConfiguration = {
  champion_id: "champion",
  champion_version: "7",
  current: null,
  version: 0,
  choices: [choice],
  profiles: ["small"],
  missing: [],
  automation_missing: [],
};
const deadline = "2099-01-01T12:00:00+07:00";
const active: CtConfiguration = {
  ...initial,
  version: 1,
  current: {
    ...choice,
    ...pair,
    training_cpu_profile: "small",
    champion_id: "champion",
    episode: "first",
    mode: "live",
    deadline,
    seed: 1701,
    window_seconds: 900,
    grace_seconds: 120,
    quota: { verify: 10, train: 6, gate: 4 },
  },
};

function page(search = "?tab=configuration", language: "en" | "vi" = "en") {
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
    { initialEntries: ["/dashboard/projects/project/ct" + search], language },
  );
}

const activate = () => screen.getByRole("button", { name: "Activate episode" });

beforeEach(() => {
  get.mockReset();
  put.mockReset();
});

it("opens setup from the empty overview, retries the same B4 request and reads back server state", async () => {
  get
    .mockResolvedValueOnce({ data: { configured: false } })
    .mockResolvedValueOnce({ data: initial })
    .mockResolvedValue({ data: active });
  put
    .mockRejectedValueOnce(new Error("Connection interrupted"))
    .mockResolvedValueOnce({ data: { version: 1, episode: "first" } });
  const { user, queryClient } = page("");
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  await user.click(
    await screen.findByRole("button", { name: "Configure this project" }),
  );
  expect(await screen.findByText("calibration-1")).toBeVisible();
  expect(get).toHaveBeenCalledWith(
    endpoint,
    expect.objectContaining({ signal: expect.any(AbortSignal) }),
  );
  await user.click(screen.getByText("Locked Pilot parameters"));
  expect(screen.getByText("512")).toBeVisible();
  await user.click(screen.getByRole("combobox", { name: "Automation" }));
  await user.click(
    screen.getByRole("option", { name: /Automated retraining/ }),
  );
  expect(
    screen.getByRole("combobox", { name: "CPU profile" }),
  ).toHaveTextContent("small");
  for (const [label, value] of Object.entries({
    Episode: "first",
    "Deadline with UTC offset": deadline,
    "Verification quota": "10",
    "Training quota": "6",
    "Evaluation gate quota": "4",
  }))
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  await user.click(activate());
  expect(await screen.findByText("Connection interrupted")).toBeVisible();
  await user.click(activate());
  expect(
    await screen.findByText("Saved episode first · Policy 1"),
  ).toBeVisible();
  expect(put).toHaveBeenCalledTimes(2);
  expect(put.mock.calls[0]).toEqual(put.mock.calls[1]);
  expect(put).toHaveBeenCalledWith(
    endpoint,
    {
      champion_id: "champion",
      expected_version: 0,
      bundle_id: "bundle",
      lock_id: "lock",
      ...pair,
      training_cpu_profile: "small",
      episode: "first",
      mode: "live",
      deadline,
      seed: 1701,
      window_seconds: 900,
      grace_seconds: 120,
      verify: 10,
      train: 6,
      gate: 4,
    },
    { headers: { "Idempotency-Key": expect.any(String) } },
  );
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: ctQueryKeys.project("project"),
  });
  expect(screen.getByRole("link", { name: "first" })).toHaveAttribute(
    "href",
    expect.stringContaining("episode_key=first"),
  );
});

it("blocks conflicts until reload and replaces the draft with the new policy", async () => {
  get.mockResolvedValueOnce({ data: active }).mockResolvedValue({
    data: {
      ...active,
      version: 2,
      current: { ...active.current, episode: "other" },
    },
  });
  put.mockRejectedValue({
    isAxiosError: true,
    response: { status: 409, data: { error: { detail: "Champion changed" } } },
  });
  const { user } = page();
  await screen.findByDisplayValue("first");
  await user.click(activate());
  expect(await screen.findByText("Champion changed")).toBeVisible();
  expect(activate()).toBeDisabled();
  await user.click(
    screen.getByRole("button", { name: "Reload configuration" }),
  );
  expect(await screen.findByDisplayValue("other")).toBeVisible();
  expect(activate()).toBeEnabled();
  await user.click(activate());
  expect(put.mock.calls[1][1]).toMatchObject({
    expected_version: 2,
    episode: "other",
  });
});

it("keeps the expected version pinned when another editor saves", async () => {
  get
    .mockResolvedValueOnce({ data: active })
    .mockResolvedValue({ data: { ...active, version: 2 } });
  const { queryClient } = page();
  await screen.findByDisplayValue("first");
  await queryClient.invalidateQueries({
    queryKey: ctQueryKeys.configuration("project"),
  });
  await waitFor(() => expect(activate()).toBeDisabled());
  expect(await screen.findByText(/Configuration conflict/)).toBeVisible();
  expect(put).not.toHaveBeenCalled();
});

it("explains missing prerequisites in Vietnamese without offering activation", async () => {
  get.mockResolvedValue({
    data: {
      ...initial,
      choices: [],
      champion_id: null,
      missing: ["champion", "drift"],
    },
  });
  page("?tab=configuration", "vi");
  expect(
    await screen.findByText(/Hãy triển khai Champion trước/),
  ).toBeVisible();
  expect(screen.queryByRole("button", { name: "Kích hoạt kỳ" })).toBeNull();
});

it("keeps observation available without automation watchers", async () => {
  get.mockResolvedValue({
    data: { ...active, profiles: [], automation_missing: ["watchers"] },
  });
  const { user } = page();
  expect(
    await screen.findByText("Only observation is available"),
  ).toBeVisible();
  await user.click(screen.getByRole("combobox", { name: "Automation" }));
  expect(
    screen.getByRole("option", { name: /Automated retraining/ }),
  ).toBeDisabled();
  expect(activate()).toBeEnabled();
});

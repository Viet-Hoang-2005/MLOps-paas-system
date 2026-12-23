import { screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import ExperimentsPage from "./ExperimentsPage";
import { benchmark } from "test/fixtures/experiments";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/features/projects/hooks/useModelSelection", () => ({
  useModelSelection: () => ({ selectedModel: { id: "project" } }),
}));
vi.mock("@/shared/api/client", () => ({
  apiClient: {
    get: (url: string) =>
      url.endsWith("/replays/")
        ? Promise.reject(
            Object.assign(new Error(), {
              isAxiosError: true,
              response: { status: 403 },
            }),
          )
        : get(url),
  },
}));
afterEach(() => {
  get.mockReset();
});

it("links the self-service cohort to project setup without research access", async () => {
  get.mockImplementation((url: string) =>
    url.endsWith("/configuration/access/")
      ? Promise.resolve({ data: { datasets: true, revisions: true } })
      : Promise.reject(
          Object.assign(new Error(), {
            isAxiosError: true,
            response: { status: 403 },
          }),
        ),
  );
  renderWithProviders(<ExperimentsPage />);
  expect(await screen.findByRole("link", { name: "Datasets" })).toHaveAttribute(
    "href",
    "/dashboard/projects/project/ct?tab=datasets",
  );
  expect(
    screen.getByRole("link", { name: "Policy revisions" }),
  ).toHaveAttribute("href", "/dashboard/projects/project/ct?tab=revisions");
});

it("distinguishes an authorized empty catalog from denied research access", async () => {
  get.mockResolvedValue({ data: [] });
  renderWithProviders(<ExperimentsPage />);
  expect(await screen.findByText("No benchmark reports yet")).toBeVisible();
});

it("does not treat a fallback HTTP 200 as an authorized catalog", async () => {
  get.mockResolvedValue({ data: {} });
  renderWithProviders(<ExperimentsPage />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not load benchmark data",
  );
});

it("explains missing research access", async () => {
  get.mockRejectedValue(
    Object.assign(new Error(), {
      isAxiosError: true,
      response: { status: 403 },
    }),
  );
  renderWithProviders(<ExperimentsPage />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Research access required",
  );
});

it("retries a failed request and links to the versioned, labeled report", async () => {
  get.mockImplementation((url: string) =>
    url.endsWith("/configuration/access/")
      ? Promise.resolve({ data: {} })
      : reports(),
  );
  const reports = vi.fn()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValue({ data: [benchmark] });
  const { user } = renderWithProviders(<ExperimentsPage />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(
    await screen.findByRole("link", { name: benchmark.name }),
  ).toHaveAttribute("href", "/dashboard/experiments/benchmarks/report");
  expect(screen.getByText("Fixture · simulated")).toBeVisible();
  expect(screen.getByText(benchmark.checksum.slice(0, 7))).toBeInTheDocument();
  expect(screen.getByText(/2101, 2102, 2103/)).toBeVisible();
});

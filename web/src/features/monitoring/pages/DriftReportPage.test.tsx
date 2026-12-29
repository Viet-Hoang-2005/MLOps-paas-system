import { screen } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import DriftReportPage from "./DriftReportPage";

const { useDriftReportData, useRenameDriftRun } = vi.hoisted(() => ({
  useDriftReportData: vi.fn(),
  useRenameDriftRun: vi.fn(),
}));

vi.mock("@/features/monitoring/hooks/useDriftMonitoring", () => ({
  useDriftReportData,
  useRenameDriftRun,
}));

describe("DriftReportPage", () => {
  it("displays top verdict callout with affected feature filter and CT evidence link", async () => {
    useRenameDriftRun.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    });
    useDriftReportData.mockReturnValue({
      isLoading: false,
      error: null,
      data: {
        dataset_drift: true,
        drift_score: 0.5,
        drift_share: 0.3,
        number_of_columns: 2,
        number_of_drifted_columns: 1,
        production_records: 1200,
        data_quality: { status: "healthy" },
        columns: [
          {
            column_name: "age",
            column_type: "num",
            stattest_name: "ks",
            stattest_threshold: 0.05,
            drift_score: 0.01,
            drift_detected: true,
          },
          {
            column_name: "gender",
            column_type: "cat",
            stattest_name: "chisquare",
            stattest_threshold: 0.05,
            drift_score: 0.8,
            drift_detected: false,
          },
        ],
      },
    });

    const { user } = renderWithProviders(
      <Routes>
        <Route
          path="/dashboard/projects/:modelId/monitoring/report/:runId"
          element={<DriftReportPage />}
        />
      </Routes>,
      {
        initialEntries: [
          "/dashboard/projects/proj-1/monitoring/report/run-123",
        ],
      },
    );

    expect(
      screen.getByText("Data drift detected in 1 of 2 features"),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "View CT evidence" }),
    ).toHaveAttribute("href", "/dashboard/projects/proj-1/ct");

    await user.click(
      screen.getByRole("button", { name: "View affected features" }),
    );
    expect(screen.getByText("age")).toBeVisible();
    expect(screen.queryByText("gender")).toBeNull();
  });
});

import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import { Breadcrumb } from "./Breadcrumb";

describe("Breadcrumb", () => {
  it("renders links for ancestor items and aria-current=page for the last item", () => {
    renderWithProviders(
      <Breadcrumb
        items={[
          { label: "Model Projects", to: "/dashboard/projects" },
          { label: "Diabetes-logreg", to: "/dashboard/projects/p1/overview" },
          { label: "Version 3" },
        ]}
      />,
    );

    expect(
      screen.getByRole("navigation", { name: "Breadcrumb" }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Model Projects" })).toHaveAttribute(
      "href",
      "/dashboard/projects",
    );
    expect(screen.getByText("Version 3")).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});

import { screen } from "@testing-library/react";
import { Plus } from "lucide-react";
import { Link } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import { Button } from "./Button";

describe("Button", () => {
  it("supports asChild without prefix nodes", () => {
    renderWithProviders(
      <Button asChild variant="secondary" size="sm">
        <Link to="/dashboard/training">Training job</Link>
      </Button>,
    );

    const link = screen.getByRole("link", { name: "Training job" });
    expect(link).toHaveAttribute("href", "/dashboard/training");
  });

  it("supports asChild with an icon via Slottable", () => {
    renderWithProviders(
      <Button asChild icon={<Plus data-testid="btn-icon" />}>
        <Link to="/dashboard/projects">Open</Link>
      </Button>,
    );

    const link = screen.getByRole("link", { name: "Open" });
    expect(link).toHaveAttribute("href", "/dashboard/projects");
    expect(screen.getByTestId("btn-icon")).toBeInTheDocument();
  });

  it("supports link variant with inline size and ghost variant without background", () => {
    renderWithProviders(
      <>
        <Button variant="link" size="inline">
          View record
        </Button>
        <Button variant="ghost" size="icon" aria-label="Ghost action" />
      </>,
    );

    const linkBtn = screen.getByRole("button", { name: "View record" });
    expect(linkBtn.className).toContain("text-color-primary");
    expect(linkBtn.className).toContain("p-0");

    const ghostBtn = screen.getByRole("button", { name: "Ghost action" });
    expect(ghostBtn.className).toContain("bg-transparent");
    expect(ghostBtn.className).toContain("border-transparent");
  });
});

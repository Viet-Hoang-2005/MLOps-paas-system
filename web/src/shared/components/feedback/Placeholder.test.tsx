import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "test/renderWithProviders";
import { Placeholder } from "./Placeholder";

describe("Placeholder", () => {
  it("renders h2 by default and supports headingAs=h1", () => {
    const { rerender } = renderWithProviders(
      <Placeholder title="Section empty" description="Nothing here" />,
    );
    expect(
      screen.getByRole("heading", { level: 2, name: "Section empty" }),
    ).toBeInTheDocument();

    rerender(<Placeholder headingAs="h1" title="Page empty" />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Page empty" }),
    ).toBeInTheDocument();
  });

  it("renders error variant with role=alert and retry button when onRetry is passed", () => {
    const onRetry = vi.fn();
    renderWithProviders(
      <Placeholder
        variant="error"
        title="Failed to load"
        description="Network timeout"
        onRetry={onRetry}
      />,
    );

    expect(screen.getByRole("alert")).toBeInTheDocument();
    const retryBtn = screen.getByRole("button", { name: /retry/i });
    fireEvent.click(retryBtn);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

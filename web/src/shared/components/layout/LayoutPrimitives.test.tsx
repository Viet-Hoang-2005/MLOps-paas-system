import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Inline } from "./Inline";
import { MetricGrid } from "./MetricGrid";
import { PageStack } from "./PageStack";
import { Stack } from "./Stack";

describe("Layout spacing primitives", () => {
  it("renders Stack with default section gap and semantic element tag", () => {
    render(
      <Stack as="section" data-testid="stack">
        <span>Item</span>
      </Stack>,
    );
    const el = screen.getByTestId("stack");
    expect(el.tagName).toBe("SECTION");
    expect(el.className).toContain("flex");
    expect(el.className).toContain("flex-col");
    expect(el.className).toContain("gap-section");
  });

  it("renders Inline with alignment, justification, wrap, and custom gap", () => {
    render(
      <Inline
        gap="group"
        align="start"
        justify="between"
        wrap
        data-testid="inline"
      >
        <span>A</span>
        <span>B</span>
      </Inline>,
    );
    const el = screen.getByTestId("inline");
    expect(el.className).toContain("gap-group");
    expect(el.className).toContain("items-start");
    expect(el.className).toContain("justify-between");
    expect(el.className).toContain("flex-wrap");
  });

  it("renders PageStack with default page gap and optional fillHeight", () => {
    render(
      <PageStack fillHeight data-testid="page-stack">
        <span>Body</span>
      </PageStack>,
    );
    const el = screen.getByTestId("page-stack");
    expect(el.className).toContain("gap-page");
    expect(el.className).toContain("min-h-0");
    expect(el.className).toContain("flex-1");
  });

  it("renders MetricGrid with responsive columns and group gap", () => {
    render(
      <MetricGrid columns={3} data-testid="metric-grid">
        <div>Card 1</div>
      </MetricGrid>,
    );
    const el = screen.getByTestId("metric-grid");
    expect(el.className).toContain("grid-cols-1");
    expect(el.className).toContain("lg:grid-cols-3");
    expect(el.className).toContain("gap-group");
  });
});

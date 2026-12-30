import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  APP_TITLE,
  formatDocumentTitle,
  setBaseDocumentTitle,
  useDocumentTitle,
} from "./useDocumentTitle";

describe("useDocumentTitle", () => {
  beforeEach(() => {
    setBaseDocumentTitle([]);
  });

  it("formats Option A title parts with app suffix and skips empty segments", () => {
    expect(formatDocumentTitle(["Deployments", "Diabetes-logreg"])).toBe(
      `Deployments · Diabetes-logreg · ${APP_TITLE}`,
    );
    expect(formatDocumentTitle(["Model Projects", null, undefined, "  "])).toBe(
      `Model Projects · ${APP_TITLE}`,
    );
    expect(formatDocumentTitle([])).toBe(APP_TITLE);
    expect(formatDocumentTitle(["Overview", "Overview"])).toBe(
      `Overview · ${APP_TITLE}`,
    );
  });

  it("overrides base document title and restores it on unmount", () => {
    setBaseDocumentTitle(["Monitoring", "Diabetes-logreg"]);
    expect(document.title).toBe(
      `Monitoring · Diabetes-logreg · ${APP_TITLE}`,
    );

    const { rerender, unmount } = renderHook(
      ({ parts }: { parts: Array<string | null | undefined> | null }) =>
        useDocumentTitle(parts),
      {
        initialProps: {
          parts: ["Prod Monitor", "Diabetes-logreg"] as Array<
            string | null | undefined
          > | null,
        },
      },
    );

    expect(document.title).toBe(
      `Prod Monitor · Diabetes-logreg · ${APP_TITLE}`,
    );

    // Updating base title while override is active does not clobber override
    setBaseDocumentTitle(["Monitor Details", "Diabetes-logreg"]);
    expect(document.title).toBe(
      `Prod Monitor · Diabetes-logreg · ${APP_TITLE}`,
    );

    // Passing null clears override and falls back to base title
    rerender({ parts: null });
    expect(document.title).toBe(
      `Monitor Details · Diabetes-logreg · ${APP_TITLE}`,
    );

    rerender({ parts: ["Prod Monitor", "Diabetes-logreg"] });
    expect(document.title).toBe(
      `Prod Monitor · Diabetes-logreg · ${APP_TITLE}`,
    );

    unmount();
    expect(document.title).toBe(
      `Monitor Details · Diabetes-logreg · ${APP_TITLE}`,
    );
  });
});

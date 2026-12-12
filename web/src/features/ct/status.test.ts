import { describe, expect, it } from "vitest";
import { ctEn } from "./i18n/en";
import { ctVi } from "./i18n/vi";
import { activeRun, activeWindow, ctStatusTone } from "./status";

describe("CT status presentation", () => {
  it("maps API statuses to tones and names them in both locales", () => {
    expect(ctStatusTone).toMatchObject({
      awaiting_labels: "warning",
      pass: "success",
      fail: "danger",
      rolled_back: "warning",
      released: "neutral",
    });
    expect(Object.keys(ctEn.status).sort()).toEqual(
      Object.keys(ctStatusTone).sort(),
    );
    expect(Object.keys(ctVi.status).sort()).toEqual(
      Object.keys(ctStatusTone).sort(),
    );
  });

  it("polls unfinished windows and runs", () => {
    expect(activeWindow({ status: "sealed" })).toBe(true);
    expect(activeWindow({ status: "invalid" })).toBe(false);
    expect(activeWindow({ status: "decided" })).toBe(false);
    expect(activeRun({ state: "verifying_cutover" })).toBe(true);
    expect(activeRun({ state: "rolled_back" })).toBe(false);
  });
});

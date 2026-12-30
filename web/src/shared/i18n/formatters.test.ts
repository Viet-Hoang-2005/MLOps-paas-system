import { describe, expect, it } from "vitest";

import { formatDateTime } from "./formatters";

describe("formatDateTime", () => {
  it("formats timestamps as h:mm:ss AM/PM, dd/mm/yyyy by default", () => {
    const afternoon = new Date(2026, 11, 28, 17, 39, 12);
    expect(formatDateTime(afternoon, "en")).toBe("5:39:12 PM, 28/12/2026");
    expect(formatDateTime(afternoon, "vi")).toBe("5:39:12 PM, 28/12/2026");

    const midnight = new Date(2026, 0, 3, 0, 5, 9);
    expect(formatDateTime(midnight, "en")).toBe("12:05:09 AM, 03/01/2026");

    const noon = new Date(2026, 5, 15, 12, 0, 0);
    expect(formatDateTime(noon, "en")).toBe("12:00:00 PM, 15/06/2026");
  });

  it("returns em dash for invalid dates", () => {
    expect(formatDateTime("invalid-date", "en")).toBe("—");
  });
});

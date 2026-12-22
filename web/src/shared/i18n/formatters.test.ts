import { describe, expect, it } from "vitest";
import { formatBytes, formatDuration, formatRelativeTime } from "./formatters";

describe("formatters", () => {
  it("formats durations consistently", () => {
    expect(formatDuration(undefined)).toBe("—");
    expect(formatDuration(0.4)).toBe("< 1s");
    expect(formatDuration(45)).toBe("45s");
    expect(formatDuration(135)).toBe("2m 15s");
    expect(formatDuration(3660)).toBe("1h 1m");
  });

  it("formats binary byte sizes up to GiB", () => {
    expect(formatBytes(null)).toBe("—");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KiB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.00 MiB");
    expect(formatBytes(2 * 1024 * 1024 * 1024)).toBe("2.00 GiB");
  });

  it("formats relative times and handles invalid dates", () => {
    const now = new Date("2026-12-22T12:00:00Z");
    expect(formatRelativeTime("invalid", "en", now)).toBe("—");
    expect(formatRelativeTime("2026-12-22T11:55:00Z", "en", now)).toContain(
      "5",
    );
  });
});

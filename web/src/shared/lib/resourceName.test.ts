import { describe, expect, it } from "vitest";
import {
  DISPLAY_NAME_MAX_LENGTH,
  defaultDisplayName,
  formatResourceLabel,
  shortenResourceId,
  validateDisplayNameInput,
} from "./resourceName";

describe("resourceName helpers", () => {
  it("builds default display names matching backend prefix-8hex", () => {
    expect(
      defaultDisplayName("deploy", "b1c932ae-8635-4d87-a93f-7b840ebf424e"),
    ).toBe("deploy-b1c932ae");
    expect(defaultDisplayName("build", "ABCD-1234-5678")).toBe(
      "build-abcd1234",
    );
  });
  it("shortens UUID to 8 chars and SHA-256 to 7 chars", () => {
    expect(shortenResourceId("b1c932ae-8635-4d87-a93f-7b840ebf424e")).toBe(
      "b1c932ae",
    );
    expect(shortenResourceId("a".repeat(64))).toBe("aaaaaaa");
    expect(shortenResourceId("custom-id")).toBe("custom-id");
    expect(shortenResourceId("abcdef1234", 4)).toBe("abcd");
  });

  it("formats Select labels as Name · short ID", () => {
    expect(
      formatResourceLabel(
        "BAF-MLP GPU Epoch 50",
        "b1c932ae-8635-4d87-a93f-7b840ebf424e",
      ),
    ).toBe("BAF-MLP GPU Epoch 50 · b1c932ae");
    expect(
      formatResourceLabel("   ", "b1c932ae-8635-4d87-a93f-7b840ebf424e"),
    ).toBe("b1c932ae");
  });

  it("validates length, blank strings, and control characters", () => {
    expect(validateDisplayNameInput("  Mô hình Tiếng Việt  ")).toBeNull();
    expect(
      validateDisplayNameInput("a".repeat(DISPLAY_NAME_MAX_LENGTH)),
    ).toBeNull();
    expect(
      validateDisplayNameInput("a".repeat(DISPLAY_NAME_MAX_LENGTH + 1)),
    ).toBe("tooLong");
    expect(validateDisplayNameInput("   ")).toBe("empty");
    expect(validateDisplayNameInput("line1\nline2")).toBe("controlChars");
    expect(validateDisplayNameInput("tab\there")).toBe("controlChars");
  });
});

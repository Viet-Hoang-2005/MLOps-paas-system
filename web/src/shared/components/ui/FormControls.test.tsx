import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Input } from "@/shared/components/ui/Input";
import { Select } from "@/shared/components/ui/Select";
import { TextArea } from "@/shared/components/ui/TextArea";
import { renderWithProviders } from "test/renderWithProviders";

describe("Form control required indicators", () => {
  it("marks required Input, Select, and TextArea labels with a red asterisk without altering label text", () => {
    renderWithProviders(
      <div>
        <Input label="Model Name" required />
        <Input label="Display Name" />
        <Select
          label="Model Project"
          required
          value=""
          onChange={vi.fn()}
          options={[{ value: "p1", label: "Diabetes" }]}
        />
        <Select
          label="Algorithm"
          value=""
          onChange={vi.fn()}
          options={[{ value: "lr", label: "LogReg" }]}
        />
        <TextArea label="Summary" required />
        <TextArea label="Notes" />
      </div>,
    );

    const requiredInput = screen.getByLabelText("Model Name");
    expect(requiredInput).toBeRequired();
    const requiredInputLabel = screen.getByText("Model Name");
    expect(requiredInputLabel).toHaveClass(
      "after:text-color-danger",
      "after:content-['*']",
    );

    const optionalInput = screen.getByLabelText("Display Name");
    expect(optionalInput).not.toBeRequired();
    expect(screen.getByText("Display Name")).not.toHaveClass(
      "after:content-['*']",
    );

    const requiredSelect = screen.getByRole("combobox", {
      name: "Model Project",
    });
    expect(requiredSelect).toHaveAttribute("aria-required", "true");
    expect(screen.getByText("Model Project")).toHaveClass(
      "after:text-color-danger",
      "after:content-['*']",
    );

    const optionalSelect = screen.getByRole("combobox", { name: "Algorithm" });
    expect(optionalSelect).not.toHaveAttribute("aria-required");
    expect(screen.getByText("Algorithm")).not.toHaveClass(
      "after:content-['*']",
    );

    const requiredTextArea = screen.getByLabelText("Summary");
    expect(requiredTextArea).toBeRequired();
    expect(screen.getByText("Summary")).toHaveClass(
      "after:text-color-danger",
      "after:content-['*']",
    );

    const optionalTextArea = screen.getByLabelText("Notes");
    expect(optionalTextArea).not.toBeRequired();
    expect(screen.getByText("Notes")).not.toHaveClass("after:content-['*']");
  });
});

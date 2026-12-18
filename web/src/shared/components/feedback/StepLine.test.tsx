import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CheckCircle2, Database, Play } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import { StepLine, type StepLineStep } from "./StepLine";

const sampleSteps: StepLineStep[] = [
  { id: "setup", label: "Setup", state: "completed", icon: CheckCircle2 },
  { id: "datasets", label: "Datasets", state: "active", icon: Database },
  { id: "replay", label: "Replay", state: "pending", icon: Play },
];

describe("StepLine", () => {
  it("uses primary color by default and disables clicks when interactive is false", () => {
    render(<StepLine steps={sampleSteps} />);
    expect(screen.queryByRole("button")).toBeNull();
    const activeItem = screen.getByText("Datasets").closest("li");
    expect(activeItem).toHaveAttribute("aria-current", "step");
  });

  it("supports interactive clicks with custom canClickStep logic", async () => {
    const user = userEvent.setup();
    const onStepClick = vi.fn();
    render(
      <StepLine
        steps={sampleSteps}
        color="primary"
        interactive
        canClickStep={(step) => step.state !== "pending"}
        onStepClick={onStepClick}
      />,
    );

    const setupBtn = screen.getByRole("button", { name: "Setup" });
    const replayBtn = screen.getByRole("button", { name: "Replay" });
    expect(setupBtn).toBeEnabled();
    expect(replayBtn).toBeDisabled();

    await user.click(setupBtn);
    await user.click(replayBtn);
    expect(onStepClick).toHaveBeenCalledTimes(1);
    expect(onStepClick).toHaveBeenCalledWith(sampleSteps[0], 0);
  });
});

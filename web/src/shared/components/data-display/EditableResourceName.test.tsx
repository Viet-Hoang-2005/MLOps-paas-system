import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { EditableResourceName } from "./EditableResourceName";

function renderComponent(
  props: Partial<Parameters<typeof EditableResourceName>[0]> = {},
) {
  const onSave = props.onSave ?? vi.fn().mockResolvedValue(undefined);
  return {
    onSave,
    ...render(
      <MemoryRouter>
        <EditableResourceName
          name="BAF-MLP GPU Epoch 50"
          isDefaultName={false}
          onSave={onSave}
          {...props}
        />
      </MemoryRouter>,
    ),
  };
}

describe("EditableResourceName", () => {
  it("hides the pencil button when not editable and renders HTML safely as text", () => {
    renderComponent({
      name: "<script>alert(1)</script>",
      editable: false,
    });
    expect(screen.getByText("<script>alert(1)</script>")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /rename/i }),
    ).not.toBeInTheDocument();
  });

  it("stops row click propagation, saves on Enter, and cancels on Escape", async () => {
    const user = userEvent.setup();
    const rowClick = vi.fn();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <MemoryRouter>
        <div onClick={rowClick}>
          <EditableResourceName
            name="BAF-MLP"
            isDefaultName={true}
            onSave={onSave}
          />
        </div>
      </MemoryRouter>,
    );

    await user.click(screen.getByRole("button", { name: /rename/i }));
    expect(rowClick).not.toHaveBeenCalled();

    const input = screen.getByRole("textbox");
    expect(input).toHaveValue("BAF-MLP");
    // Reset button must be hidden when already using default name.
    expect(
      screen.queryByRole("button", { name: /restore default/i }),
    ).not.toBeInTheDocument();

    // Blur does NOT auto-save.
    await user.tab();
    expect(onSave).not.toHaveBeenCalled();

    // Escape cancels editing.
    await user.click(input);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

    // Re-open and save with Enter.
    await user.click(screen.getByRole("button", { name: /rename/i }));
    const nextInput = screen.getByRole("textbox");
    await user.clear(nextInput);
    await user.type(nextInput, "  Mô hình mới  {Enter}");
    await waitFor(() => expect(onSave).toHaveBeenCalledWith("Mô hình mới"));
    expect(rowClick).not.toHaveBeenCalled();
  });

  it("shows reset button only for custom names and sends null", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderComponent({ name: "Custom Name", isDefaultName: false, onSave });

    await user.click(screen.getByRole("button", { name: /rename/i }));
    await user.click(screen.getByRole("button", { name: /restore default/i }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith(null));
  });

  it("preserves draft text and shows inline error on validation or API failure", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockRejectedValueOnce(new Error("Conflict"));
    renderComponent({ name: "Initial", isDefaultName: false, onSave });

    await user.click(screen.getByRole("button", { name: /rename/i }));
    const input = screen.getByRole("textbox");
    await user.clear(input);
    await user.type(input, "   ");
    await user.click(screen.getByRole("button", { name: /save name/i }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, "New Name");
    await user.click(screen.getByRole("button", { name: /save name/i }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveValue("New Name");
  });

  it("keeps the in-progress draft when prop name updates during polling", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <MemoryRouter>
        <EditableResourceName
          name="Old Name"
          isDefaultName={false}
          onSave={onSave}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByRole("button", { name: /rename/i }));
    const input = screen.getByRole("textbox");
    await user.clear(input);
    await user.type(input, "Typing In Progress");

    rerender(
      <MemoryRouter>
        <EditableResourceName
          name="Polled Server Name"
          isDefaultName={false}
          onSave={onSave}
        />
      </MemoryRouter>,
    );

    expect(screen.getByRole("textbox")).toHaveValue("Typing In Progress");
  });
});

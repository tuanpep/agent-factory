import { fireEvent, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import type { RuleRow } from "../_lib/rules";
import { PermissionRulesEditor, RulesEditor } from "./rules-editor";

function Harness({
  initial,
  onChange,
  disabled,
  error,
}: {
  initial: RuleRow[];
  onChange?: (rows: RuleRow[]) => void;
  disabled?: boolean;
  error?: string;
}) {
  const [rows, setRows] = useState(initial);
  return (
    <PermissionRulesEditor
      id="field-permission"
      label="Own rules"
      rows={rows}
      error={error}
      disabled={disabled}
      onChange={(next) => {
        setRows(next);
        onChange?.(next);
      }}
    />
  );
}

describe("RulesEditor", () => {
  it("adds, edits and removes rules while keeping their order", () => {
    const onChange = vi.fn();
    render(
      <Harness
        onChange={onChange}
        initial={[
          { tool: "write_file", pattern: "*.md", action: "allow" },
          { tool: "*", pattern: "", action: "ask" },
        ]}
      />,
    );

    expect(screen.getByText(/Last matching pattern wins/)).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Own rules" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(
      screen.getByRole("button", { name: "Move * up" }),
    ).not.toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Move * up" }));
    expect(onChange).toHaveBeenLastCalledWith([
      { tool: "*", pattern: "", action: "ask" },
      { tool: "write_file", pattern: "*.md", action: "allow" },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
    expect(onChange).toHaveBeenLastCalledWith([
      { tool: "*", pattern: "", action: "ask" },
      { tool: "write_file", pattern: "*.md", action: "allow" },
      { tool: "", pattern: "", action: "ask" },
    ]);

    const toolInputs = screen.getAllByLabelText("Tool");
    fireEvent.change(toolInputs[0]!, { target: { value: "read_file" } });
    expect(onChange).toHaveBeenLastCalledWith([
      { tool: "read_file", pattern: "", action: "ask" },
      { tool: "write_file", pattern: "*.md", action: "allow" },
      { tool: "", pattern: "", action: "ask" },
    ]);

    fireEvent.click(
      screen.getByRole("button", { name: "Remove rule write_file (*.md)" }),
    );
    expect(onChange).toHaveBeenLastCalledWith([
      { tool: "read_file", pattern: "", action: "ask" },
      { tool: "", pattern: "", action: "ask" },
    ]);
  });

  it("shows the empty state, error and read-only controls", () => {
    const onChange = vi.fn();
    render(
      <Harness
        initial={[]}
        disabled
        error="Every rule needs a tool."
        onChange={onChange}
      />,
    );
    expect(
      screen.getByText("No rules yet. Add one below."),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Every rule needs a tool.",
    );
    expect(screen.getByRole("button", { name: "Add rule" })).toBeDisabled();
  });

  it("keeps the earlier RulesEditor export for existing screens", () => {
    expect(RulesEditor).toBe(PermissionRulesEditor);
  });
});

import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { JsonField } from "./json-field";

function Harness({ onValue }: { onValue?: (value: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <JsonField
      label="Advanced JSON"
      value={value}
      onChange={(next) => {
        setValue(next);
        onValue?.(next);
      }}
    />
  );
}

describe("JsonField", () => {
  it("shows an inline error for invalid JSON and disables formatting", () => {
    render(<Harness />);
    const field = screen.getByLabelText("Advanced JSON");
    fireEvent.change(field, { target: { value: "{ bad" } });
    const error = screen.getByRole("alert");
    expect(error).toHaveTextContent("Enter valid JSON.");
    expect(field).toHaveAttribute("aria-describedby", error.id);
    expect(screen.getByRole("button", { name: "Format JSON" })).toBeDisabled();
  });

  it("formats valid JSON into indented text", () => {
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    const field = screen.getByLabelText("Advanced JSON");
    fireEvent.change(field, { target: { value: '{"a":1,"b":[2,3]}' } });
    expect(screen.queryByText("Enter valid JSON.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Format JSON" }));
    expect(field).toHaveValue('{\n  "a": 1,\n  "b": [\n    2,\n    3\n  ]\n}');
    expect(onValue).toHaveBeenLastCalledWith(
      '{\n  "a": 1,\n  "b": [\n    2,\n    3\n  ]\n}',
    );
  });

  it("shows a supplied validation error instead of the syntax error", () => {
    render(
      <JsonField
        label="Parameters"
        value="{}"
        onChange={() => {}}
        error="Schema is not supported"
      />,
    );
    expect(screen.getByText("Schema is not supported")).toBeInTheDocument();
  });
});

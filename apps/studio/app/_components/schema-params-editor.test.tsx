import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { SchemaParamsEditor } from "./schema-params-editor";

const flatSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    id: { type: "string", description: "Order ID" },
  },
  required: ["id"],
};

function Harness({
  initial = flatSchema,
  onValue,
}: {
  initial?: unknown;
  onValue?: (value: unknown) => void;
}) {
  const [value, setValue] = useState<unknown>(initial);
  return (
    <SchemaParamsEditor
      label="Parameters"
      value={value}
      onChange={(next) => {
        setValue(next);
        onValue?.(next);
      }}
    />
  );
}

describe("SchemaParamsEditor", () => {
  it("round-trips flat rows through the schema object", () => {
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);

    expect(screen.getByLabelText("Name 1")).toHaveValue("id");
    expect(screen.getByLabelText("Type 1")).toHaveValue("string");
    expect(screen.getByLabelText("Required 1")).toBeChecked();
    expect(screen.getByLabelText("Description 1")).toHaveValue("Order ID");

    fireEvent.click(screen.getByRole("button", { name: "Add parameter" }));
    fireEvent.change(screen.getByLabelText("Name 2"), {
      target: { value: "limit" },
    });
    fireEvent.change(screen.getByLabelText("Type 2"), {
      target: { value: "number" },
    });
    fireEvent.click(screen.getByLabelText("Required 2"));
    fireEvent.change(screen.getByLabelText("Description 2"), {
      target: { value: "Max items" },
    });

    expect(onValue).toHaveBeenLastCalledWith({
      type: "object",
      additionalProperties: false,
      properties: {
        id: { type: "string", description: "Order ID" },
        limit: { type: "number", description: "Max items" },
      },
      required: ["id", "limit"],
    });

    fireEvent.click(screen.getByRole("button", { name: "Remove id" }));
    expect(onValue).toHaveBeenLastCalledWith({
      type: "object",
      additionalProperties: false,
      properties: {
        limit: { type: "number", description: "Max items" },
      },
      required: ["limit"],
    });
  });

  it("switches to JsonField and preserves an unsupported schema", () => {
    const unsupported = {
      type: "object",
      properties: {
        nested: { type: "object", properties: { value: { type: "string" } } },
      },
    };
    const onValue = vi.fn();
    render(<Harness initial={unsupported} onValue={onValue} />);

    const field = screen.getByLabelText("Parameters");
    expect(field).toHaveValue(JSON.stringify(unsupported, null, 2));
    expect(
      screen.queryByRole("button", { name: "Add parameter" }),
    ).not.toBeInTheDocument();

    const edited = {
      type: "object",
      properties: { id: { type: "string", enum: ["a", "b"] } },
      required: ["id"],
    };
    fireEvent.change(field, { target: { value: JSON.stringify(edited) } });
    expect(onValue).toHaveBeenLastCalledWith(edited);
    expect(screen.getByLabelText("Parameters")).toHaveValue(
      JSON.stringify(edited),
    );
  });

  it("can switch structured rows to JSON and back", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Edit as JSON" }));
    expect(screen.getByLabelText("Parameters")).toHaveValue(
      JSON.stringify(flatSchema, null, 2),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Use structured rows" }),
    );
    expect(screen.getByLabelText("Name 1")).toHaveValue("id");
  });

  it("announces an error and describes the structured group with it", () => {
    render(
      <SchemaParamsEditor
        label="Parameters"
        value={flatSchema}
        onChange={() => {}}
        error="Parameters are invalid"
      />,
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Parameters are invalid");
    expect(screen.getByRole("group", { name: "Parameters" })).toHaveAttribute(
      "aria-describedby",
      alert.id,
    );
  });
});

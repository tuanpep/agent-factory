import { Toolbox } from "@xone/contracts/toolbox";
import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { OperationEditor } from "./operation-editor";
import {
  importedOperation,
  type OperationDraft,
} from "../../_lib/toolbox-form";

vi.setConfig({ testTimeout: 20000 });

const operation = importedOperation(
  Toolbox.HttpOperation.parse({
    name: "get_order",
    title: "Get order",
    description: "Look up one order.",
    method: "GET",
    path: "/orders/{id}",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: { id: { type: "string" }, expand: { type: "string" } },
    },
    bind: { id: "path" },
    fixed: { query: {} },
    response: {},
    output: {
      schema: { type: "object", properties: { id: { type: "string" } } },
      select: ["id", "items[*].sku"],
    },
    examples: [{ arguments: { id: "ord_1" } }],
    risk: "read",
    idempotent: true,
    deprecated: false,
  }),
);

function Harness({ onChange }: { onChange?: (value: OperationDraft) => void }) {
  const [value, setValue] = useState(operation);
  return (
    <OperationEditor
      operation={value}
      prefix="sources.0.operations.0"
      issues={{}}
      readOnly={false}
      fallbackName="get_order"
      onChange={(patch) => {
        const next = { ...value, ...patch };
        setValue(next);
        onChange?.(next);
      }}
      onRemove={vi.fn()}
    />
  );
}

it("renders and edits operation v2 fields", () => {
  const onChange = vi.fn();
  render(<Harness onChange={onChange} />);

  expect(screen.getByLabelText(/^Title/)).toHaveValue("Get order");
  expect(screen.getByRole("checkbox", { name: /Idempotent/ })).toBeChecked();
  expect(
    screen.getByRole("checkbox", { name: /Deprecated/ }),
  ).not.toBeChecked();
  expect(screen.getByLabelText("Output schema (JSON)")).toHaveValue(
    JSON.stringify(
      operation.outputSchema ? JSON.parse(operation.outputSchema) : {},
      null,
      2,
    ),
  );
  expect(screen.getByText("id")).toBeInTheDocument();
  expect(screen.getByText("items[*].sku")).toBeInTheDocument();
  expect(screen.getByLabelText("Examples (JSON)")).toHaveValue(
    operation.examples,
  );

  fireEvent.change(screen.getByLabelText(/^Title/), {
    target: { value: "Fetch order" },
  });
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: "Fetch order" }),
  );

  fireEvent.click(screen.getByRole("checkbox", { name: /Deprecated/ }));
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ deprecated: true }),
  );

  expect(screen.getByLabelText("Binding 1 argument")).toHaveValue("id");
  fireEvent.click(screen.getByRole("button", { name: "Add binding" }));
  fireEvent.change(screen.getByLabelText("Binding 2 argument"), {
    target: { value: "expand" },
  });
  fireEvent.change(screen.getByLabelText("Binding 2 wire name"), {
    target: { value: "expand" },
  });
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      bind: expect.arrayContaining([
        expect.objectContaining({ argument: "expand", name: "expand" }),
      ]),
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Remove binding 2" }));
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      bind: [expect.objectContaining({ argument: "id" })],
    }),
  );

  fireEvent.change(screen.getByLabelText("Examples (JSON)"), {
    target: { value: '[{"arguments":{"id":"ord_2"}}]' },
  });
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      examples: '[{"arguments":{"id":"ord_2"}}]',
    }),
  );
});

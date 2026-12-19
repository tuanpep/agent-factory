import { Client } from "@xone/contracts/client";
import { Toolbox } from "@xone/contracts/toolbox";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { TestPanel } from "./test-panel";
import { toDraft, type ToolboxDraft } from "../../_lib/toolbox-form";

vi.setConfig({ testTimeout: 20000 });

const mocks = vi.hoisted(() => ({
  test: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    toolbox: {
      test: (...args: unknown[]) => mocks.test(...args),
    },
  },
}));

const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const STAMP = "2026-01-01T00:00:00.000Z";

function draft(): ToolboxDraft {
  return toDraft(
    Toolbox.Spec.parse({
      name: "orders",
      description: "Read and write orders.",
      category: "sales",
      prefix: "orders",
      enabled: true,
      sources: [
        {
          type: "api",
          id: "orders-api",
          name: "Orders API",
          baseUrl: "https://orders.example/api",
          operations: [
            {
              name: "get_order",
              description: "Look up one order.",
              method: "GET",
              path: "/orders/{id}",
              parameters: {
                type: "object",
                additionalProperties: false,
                required: ["id"],
                properties: {
                  id: { type: "string", description: "Order ID" },
                  limit: { type: "integer" },
                  active: { type: "boolean" },
                },
              },
              risk: "read",
            },
            {
              name: "save_order",
              description: "Save an order.",
              method: "POST",
              path: "/orders",
              parameters: {
                type: "object",
                additionalProperties: false,
                required: ["id"],
                properties: {
                  id: { type: "string", description: "Order ID" },
                },
              },
              risk: "write",
            },
            {
              name: "filter_orders",
              description: "Filter orders.",
              method: "POST",
              path: "/orders/filter",
              parameters: {
                type: "object",
                additionalProperties: false,
                properties: {
                  filter: {
                    type: "object",
                    properties: { status: { type: "string" } },
                  },
                },
              },
              risk: "read",
            },
          ],
        },
      ],
    }),
  );
}

async function pickOperation(name: string) {
  fireEvent.click(screen.getByRole("combobox", { name: "Operation" }));
  fireEvent.click(await screen.findByText(name));
}

function request(
  overrides: Partial<Toolbox.TestRequest> = {},
): Toolbox.TestRequest {
  return {
    method: "GET",
    url: "https://orders.example/api/orders/123",
    headers: { accept: "application/json" },
    ...overrides,
  };
}

beforeEach(() => {
  mocks.test.mockReset();
});

it("runs a read test with structured arguments and shows the result", async () => {
  mocks.test.mockResolvedValueOnce({
    passed: true,
    confirmationRequired: false,
    operation: "get_order",
    request: request(),
    output: '{"id":"123"}',
  });
  render(
    <TestPanel
      toolboxID={TOOLBOX_ID}
      draft={draft()}
      lastTest={null}
      canManage
      dirty={false}
    />,
  );
  expect(screen.getByText("Read")).toBeInTheDocument();
  expect(screen.getByLabelText(/^id(?! \d)/)).toHaveValue("");
  expect(screen.getByLabelText("limit")).toBeInTheDocument();
  expect(screen.getByLabelText("active")).not.toBeChecked();

  fireEvent.change(screen.getByLabelText(/^id(?! \d)/), {
    target: { value: "123" },
  });
  fireEvent.change(screen.getByLabelText("limit"), {
    target: { value: "5" },
  });
  fireEvent.click(screen.getByLabelText("active"));
  fireEvent.click(screen.getByRole("button", { name: "Test" }));

  await waitFor(() => expect(mocks.test).toHaveBeenCalledTimes(1));
  expect(mocks.test).toHaveBeenCalledWith(TOOLBOX_ID, {
    operation: "get_order",
    arguments: { id: "123", limit: 5, active: true },
  });
  expect(await screen.findByText("Test result")).toBeInTheDocument();
  expect(screen.getByText("Passed")).toBeInTheDocument();
  expect(
    screen.getByText("https://orders.example/api/orders/123", { exact: false }),
  ).toBeInTheDocument();
  expect(screen.getByText('{"id":"123"}')).toBeInTheDocument();
});

it("validates structured arguments before calling the server", async () => {
  render(
    <TestPanel
      toolboxID={TOOLBOX_ID}
      draft={draft()}
      lastTest={null}
      canManage
      dirty={false}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Test" }));
  expect(screen.getByText("Check test arguments")).toBeInTheDocument();
  expect(screen.getAllByText("Required").length).toBeGreaterThan(0);
  expect(screen.getByText(/id: Required/)).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.getByLabelText(/^id(?! \d)/)).toHaveFocus(),
  );
  expect(mocks.test).not.toHaveBeenCalled();
});

it("uses the JSON field when operation parameters are not simple", async () => {
  mocks.test.mockResolvedValueOnce({
    passed: true,
    confirmationRequired: false,
    operation: "filter_orders",
    request: request(),
    output: "[]",
  });
  render(
    <TestPanel
      toolboxID={TOOLBOX_ID}
      draft={draft()}
      lastTest={null}
      canManage
      dirty={false}
    />,
  );
  await pickOperation("filter_orders");

  const field = await screen.findByLabelText("Arguments (JSON)");
  fireEvent.change(field, { target: { value: "[1]" } });
  fireEvent.click(screen.getByRole("button", { name: "Test" }));
  expect(screen.getByText("Enter a JSON object.")).toBeInTheDocument();
  expect(mocks.test).not.toHaveBeenCalled();

  fireEvent.change(field, {
    target: { value: '{"filter":{"status":"open"}}' },
  });
  fireEvent.click(screen.getByRole("button", { name: "Test" }));
  await waitFor(() => expect(mocks.test).toHaveBeenCalledTimes(1));
  expect(mocks.test).toHaveBeenCalledWith(TOOLBOX_ID, {
    operation: "filter_orders",
    arguments: { filter: { status: "open" } },
  });
});

it("previews a write test, confirms with the token and clears on cancel", async () => {
  const previewResult: Toolbox.TestResult = {
    passed: false,
    confirmationRequired: true,
    confirmationToken: "token-1",
    operation: "save_order",
    request: request({
      method: "POST",
      url: "https://orders.example/api/orders",
      headers: {
        accept: "application/json",
        authorization: "Bearer ${secret:ORDERS_TOKEN}",
      },
      body: { id: "123" },
    }),
  };
  const finalResult: Toolbox.TestResult = {
    passed: true,
    confirmationRequired: false,
    operation: "save_order",
    request: previewResult.request,
    output: '{"saved":true}',
  };
  mocks.test
    .mockResolvedValueOnce(previewResult)
    .mockResolvedValueOnce(finalResult);

  render(
    <TestPanel
      toolboxID={TOOLBOX_ID}
      draft={draft()}
      lastTest={null}
      canManage
      dirty={false}
    />,
  );
  await pickOperation("save_order");
  expect(screen.getByText("Write")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/^id(?! \d)/), {
    target: { value: "123" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Test" }));

  expect(await screen.findByText("Request preview")).toBeInTheDocument();
  expect(screen.getByText(/Secret values are redacted/)).toBeInTheDocument();
  expect(
    screen.getByText("authorization: Bearer ${secret:ORDERS_TOKEN}"),
  ).toBeInTheDocument();
  expect(
    screen.getByText("POST https://orders.example/api/orders", {
      exact: false,
    }),
  ).toBeInTheDocument();
  expect(screen.getByText("Confirm")).toBeInTheDocument();
  expect(screen.getByText("Cancel")).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText(/^id(?! \d)/), {
    target: { value: "999" },
  });
  expect(
    screen.getByText(
      "The draft or arguments changed. Run Test again to preview the request.",
    ),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
  fireEvent.change(screen.getByLabelText(/^id(?! \d)/), {
    target: { value: "123" },
  });

  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  await waitFor(() => expect(mocks.test).toHaveBeenCalledTimes(2));
  expect(mocks.test).toHaveBeenLastCalledWith(TOOLBOX_ID, {
    operation: "save_order",
    arguments: { id: "123" },
    confirm: true,
    confirmationToken: "token-1",
  });
  expect(await screen.findByText("Test result")).toBeInTheDocument();
  expect(screen.getByText("Passed")).toBeInTheDocument();
  expect(screen.queryByText("Request preview")).toBeNull();
});

it("cancels a preview without sending the confirmed call", async () => {
  mocks.test.mockResolvedValueOnce({
    passed: false,
    confirmationRequired: true,
    confirmationToken: "token-2",
    operation: "save_order",
    request: request({ method: "POST" }),
  });
  render(
    <TestPanel
      toolboxID={TOOLBOX_ID}
      draft={draft()}
      lastTest={null}
      canManage
      dirty={false}
    />,
  );
  await pickOperation("save_order");
  fireEvent.change(screen.getByLabelText(/^id(?! \d)/), {
    target: { value: "123" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Test" }));
  expect(await screen.findByText("Request preview")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByText("Request preview")).toBeNull();
  expect(mocks.test).toHaveBeenCalledTimes(1);
});

it("shows server failures and test errors", async () => {
  mocks.test
    .mockRejectedValueOnce(
      new Client.Error(400, "Invalid test input", [
        { path: ["arguments"], message: "Bad arguments" },
      ]),
    )
    .mockResolvedValueOnce({
      passed: false,
      confirmationRequired: false,
      operation: "get_order",
      request: request(),
      error: "Request failed with 500",
    });
  render(
    <TestPanel
      toolboxID={TOOLBOX_ID}
      draft={draft()}
      lastTest={null}
      canManage
      dirty={false}
    />,
  );
  fireEvent.change(screen.getByLabelText(/^id(?! \d)/), {
    target: { value: "123" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Test" }));
  expect(await screen.findByText("Could not run the test")).toBeInTheDocument();
  expect(screen.getByText("Invalid test input")).toBeInTheDocument();
  expect(screen.getByText(/Bad arguments/)).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Test" }));
  expect(await screen.findByText("Failed")).toBeInTheDocument();
  expect(screen.getByText("Request failed with 500")).toBeInTheDocument();
});

it("shows disabled states for new, dirty or read-only toolboxes", () => {
  const { unmount } = render(
    <TestPanel
      toolboxID={undefined}
      draft={draft()}
      lastTest={null}
      canManage
      dirty={false}
    />,
  );
  expect(
    screen.getByText("Save the draft before testing."),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Test" })).toBeDisabled();
  unmount();

  render(
    <TestPanel
      toolboxID={TOOLBOX_ID}
      draft={draft()}
      lastTest={null}
      canManage={false}
      dirty={false}
    />,
  );
  expect(
    screen.getByText(/Only the toolbox owner or an admin can edit/),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Test" })).toBeDisabled();
});

it("renders the last saved test summary", () => {
  const lastTest: Toolbox.TestRecord = {
    id: "tst_01900000-0000-7000-8000-000000000009",
    toolboxID: TOOLBOX_ID,
    version: 3,
    operation: "get_order",
    input: { id: "123" },
    result: {
      passed: true,
      confirmationRequired: false,
      operation: "get_order",
      request: request(),
      output: "ok",
    },
    passed: true,
    createdAt: STAMP,
  };
  render(
    <TestPanel
      toolboxID={TOOLBOX_ID}
      draft={draft()}
      lastTest={lastTest}
      canManage
      dirty={false}
    />,
  );
  expect(screen.getByText("Last saved test")).toBeInTheDocument();
  expect(screen.getByText("get_order · v3")).toBeInTheDocument();
  expect(
    screen.getByText("GET https://orders.example/api/orders/123"),
  ).toBeInTheDocument();
  expect(screen.getAllByText("Passed").length).toBeGreaterThan(0);
});

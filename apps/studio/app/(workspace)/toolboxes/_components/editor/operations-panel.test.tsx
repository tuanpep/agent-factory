import { Client } from "@xone/contracts/client";
import { Toolbox } from "@xone/contracts/toolbox";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { OperationsPanel } from "./operations-panel";
import { toDraft, type SourceDraft } from "../../_lib/toolbox-form";

vi.setConfig({ testTimeout: 60000 });

const mocks = vi.hoisted(() => ({
  importDocument: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    toolbox: {
      import: (...args: unknown[]) => mocks.importDocument(...args),
    },
  },
}));

const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const STAMP = "2026-01-01T00:00:00.000Z";

function spec(multipleSources = false): Toolbox.Spec {
  return Toolbox.Spec.parse({
    name: "orders",
    description: "Read orders.",
    category: "sales",
    prefix: "orders",
    enabled: true,
    sources: [
      {
        type: "api",
        id: "orders-api",
        name: "Orders API",
        baseUrl: "https://orders.example/api",
        allowHosts: ["orders.example"],
        limits: {
          timeoutMs: 5000,
          maxRequestBytes: 1024,
          maxResponseBytes: 2048,
          maxRedirects: 2,
          retries: 1,
          rateLimitPerMinute: 10,
        },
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
              },
            },
            fixed: { query: { expand: "items" } },
            response: { select: ["id", "status"], maxBytes: 1000 },
            risk: "read",
            category: "orders",
          },
        ],
      },
      ...(multipleSources
        ? [
            {
              type: "api" as const,
              id: "users-api",
              name: "Users API",
              baseUrl: "https://users.example/api",
              operations: [
                {
                  name: "list_users",
                  description: "List users.",
                  method: "GET",
                  path: "/users",
                  parameters: {
                    type: "object",
                    additionalProperties: false,
                    properties: { limit: { type: "integer" } },
                    required: [],
                  },
                  risk: "read",
                },
              ],
            },
          ]
        : []),
    ],
  });
}

function detail(source = spec()): Toolbox.Detail {
  return {
    id: TOOLBOX_ID,
    spec: source,
    draftVersion: 3,
    draftHash: "a".repeat(64),
    publishedVersion: 2,
    publishedHash: "a".repeat(64),
    publishedAt: STAMP,
    lastTest: null,
    ownerID: null,
    ownerName: null,
    reviewState: null,
    review: null,
    createdAt: STAMP,
    updatedAt: STAMP,
  };
}

function Harness({
  initial,
  selected: initialSelected,
  readOnly = false,
  dirty = false,
  issues = {},
  onSelect,
  onImported,
  onConflict,
}: {
  initial: SourceDraft[];
  selected?: string;
  readOnly?: boolean;
  dirty?: boolean;
  issues?: Record<string, string>;
  onSelect?: (value: string | undefined) => void;
  onImported?: (value: Toolbox.Detail) => void;
  onConflict?: (value: Toolbox.Conflict) => void;
}) {
  const [sources, setSources] = useState(initial);
  const [selected, setSelected] = useState(initialSelected);
  return (
    <OperationsPanel
      sources={sources}
      issues={issues}
      labels={{ items: {} }}
      readOnly={readOnly}
      selected={selected}
      toolboxID={TOOLBOX_ID}
      expectedDraftVersion={3}
      dirty={dirty}
      onSelect={(value) => {
        setSelected(value);
        onSelect?.(value);
      }}
      onChange={setSources}
      onImported={onImported ?? vi.fn()}
      onConflict={onConflict ?? vi.fn()}
    />
  );
}

function middleSpec(): Toolbox.Spec {
  const parameters = {
    type: "object",
    additionalProperties: false,
    required: ["id"],
    properties: { id: { type: "string" } },
  };
  return Toolbox.Spec.parse({
    name: "orders",
    description: "Three operations.",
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
            name: "op_a",
            description: "A",
            method: "GET",
            path: "/a",
            parameters,
            fixed: { query: { a: "1" } },
            risk: "read",
          },
          {
            name: "op_b",
            description: "B",
            method: "GET",
            path: "/b",
            parameters,
            fixed: { query: { b: "2" } },
            risk: "read",
          },
          {
            name: "op_c",
            description: "C",
            method: "GET",
            path: "/c",
            parameters,
            fixed: { query: { c: "3" } },
            risk: "read",
          },
        ],
      },
    ],
  });
}

beforeEach(() => {
  mocks.importDocument.mockReset();
});

it("edits operation basics, risk, parameters, fixed query and response", () => {
  const onSelect = vi.fn();
  render(
    <Harness
      initial={toDraft(spec()).sources}
      selected="0:0"
      onSelect={onSelect}
    />,
  );

  const row = screen.getByRole("button", { name: /^GET\s+get_order\s+Read$/ });
  expect(row).toHaveTextContent("GET");
  expect(row).toHaveTextContent("Read");
  expect(screen.getByLabelText(/^Name(?! \d)/)).toHaveValue("get_order");
  expect(screen.getByLabelText(/^Description(?! \d)/)).toHaveValue(
    "Look up one order.",
  );
  expect(screen.getByLabelText(/^Path(?! \d)/)).toHaveValue("/orders/{id}");
  expect(screen.getByPlaceholderText("/items/{id}")).toBeInTheDocument();
  expect(screen.getByLabelText(/^Category(?! \d)/)).toHaveValue("orders");

  fireEvent.change(screen.getByLabelText(/^Name(?! \d)/), {
    target: { value: "read_order" },
  });
  fireEvent.change(screen.getByLabelText(/^Path(?! \d)/), {
    target: { value: "/orders/{orderId}" },
  });
  expect(
    screen.getByRole("button", { name: /^GET\s+read_order\s+Read$/ }),
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole("radio", { name: "Write" }));
  expect(screen.getByText("Ask")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: "Destructive" }));
  expect(
    screen.getByText("Destructive operations are never remembered."),
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Advanced JSON" }));
  const parameters = screen.getByLabelText("Parameters (Advanced JSON)");
  const updatedSchema = {
    type: "object",
    additionalProperties: false,
    required: ["ref"],
    properties: { ref: { type: "string" } },
  };
  fireEvent.change(parameters, {
    target: { value: JSON.stringify(updatedSchema) },
  });
  expect(screen.getByLabelText("Parameters (Advanced JSON)")).toHaveValue(
    JSON.stringify(updatedSchema),
  );
  fireEvent.click(screen.getByRole("button", { name: "Use structured rows" }));
  expect(screen.getByLabelText("Name 1")).toHaveValue("ref");

  fireEvent.click(screen.getByRole("button", { name: "Add row" }));
  fireEvent.change(screen.getByLabelText("Key 2"), {
    target: { value: "limit" },
  });
  fireEvent.change(screen.getByLabelText("Value 2"), {
    target: { value: "10" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Edit query as JSON" }));
  expect(screen.getByLabelText("Fixed query (JSON)")).toHaveValue(
    JSON.stringify({ expand: "items", limit: "10" }, null, 2),
  );

  fireEvent.change(screen.getByLabelText("Max response bytes"), {
    target: { value: "500" },
  });
  expect(screen.getByLabelText("Max response bytes")).toHaveValue("500");
  expect(screen.getByText("id")).toBeInTheDocument();
  expect(screen.getByText("status")).toBeInTheDocument();

  fireEvent.click(
    screen.getByRole("button", { name: "Remove operation read_order" }),
  );
  expect(
    screen.getAllByText("No operations in this source.").length,
  ).toBeGreaterThan(0);
});

it("adds and removes operations while selecting them in the URL", () => {
  const onSelect = vi.fn();
  render(
    <Harness
      initial={toDraft(spec()).sources}
      selected="0:0"
      onSelect={onSelect}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Add operation" }));
  expect(onSelect).toHaveBeenLastCalledWith("0:1");
  expect(screen.getByLabelText(/^Name(?! \d)/)).toHaveValue("get_item");
  expect(
    screen.getByRole("button", { name: /^GET\s+get_item\s+Read$/ }),
  ).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Remove operation get_item" }),
  );
  expect(onSelect).toHaveBeenLastCalledWith("0:0");
  expect(screen.getByLabelText(/^Name(?! \d)/)).toHaveValue("get_order");
});

it("removes a middle operation without carrying stale fixed query or editor state", () => {
  render(
    <Harness
      initial={toDraft(middleSpec()).sources}
      selected="0:1"
      onSelect={vi.fn()}
    />,
  );
  expect(screen.getByLabelText(/^Name(?! \d)/)).toHaveValue("op_b");
  expect(screen.getByLabelText("Key 1")).toHaveValue("b");
  expect(screen.getByLabelText("Value 1")).toHaveValue("2");

  fireEvent.click(screen.getByRole("button", { name: "Advanced JSON" }));
  expect(
    screen.getByLabelText("Parameters (Advanced JSON)"),
  ).toBeInTheDocument();

  fireEvent.click(
    screen.getByRole("button", { name: "Remove operation op_b" }),
  );
  expect(screen.getByLabelText(/^Name(?! \d)/)).toHaveValue("op_c");
  expect(screen.getByLabelText("Key 1")).toHaveValue("c");
  expect(screen.getByLabelText("Value 1")).toHaveValue("3");
  expect(screen.queryByLabelText("Parameters (Advanced JSON)")).toBeNull();
  expect(screen.getByLabelText("Name 1")).toHaveValue("id");

  fireEvent.change(screen.getByLabelText("Value 1"), {
    target: { value: "30" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Edit query as JSON" }));
  expect(screen.getByLabelText("Fixed query (JSON)")).toHaveValue(
    JSON.stringify({ c: "30" }, null, 2),
  );
});

it("shows a source selector and follows an operation selected from the URL", () => {
  render(
    <Harness
      initial={toDraft(spec(true)).sources}
      selected="1:0"
      onSelect={vi.fn()}
    />,
  );
  expect(
    screen.getByRole("combobox", { name: "API source" }),
  ).toBeInTheDocument();
  expect(screen.getByLabelText(/^Name(?! \d)/)).toHaveValue("list_users");
  expect(
    screen.getByRole("button", { name: /^GET\s+list_users\s+Read$/ }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /get_order/ })).toBeNull();
});

it("shows operation validation errors in the row, inline and in the summary", () => {
  render(
    <Harness
      initial={toDraft(spec()).sources}
      selected="0:0"
      issues={{ "sources.0.operations.0.path": "Enter a path" }}
    />,
  );
  expect(
    screen.getByRole("img", { name: "Has validation errors" }),
  ).toBeInTheDocument();
  expect(screen.getByText("Fix operation issues")).toBeInTheDocument();
  expect(screen.getAllByText(/Enter a path/).length).toBeGreaterThan(0);
  expect(screen.getByLabelText(/^Path(?! \d)/)).toHaveAccessibleDescription(
    /Enter a path/,
  );
});

it("runs the OpenAPI preview and add-selected flow", async () => {
  const onImported = vi.fn();
  const previewResult = {
    detail: detail(),
    info: { title: "Orders", version: "1.0", baseUrl: "https://api.example" },
    operations: [
      {
        key: "GET /orders",
        name: "list_orders",
        description: "List orders.",
        method: "GET",
        path: "/orders",
        risk: "read",
        category: "orders",
        compatible: true,
        warnings: [],
        operation: {
          name: "list_orders",
          description: "List orders.",
          method: "GET",
          path: "/orders",
          parameters: {},
          fixed: { query: {} },
          response: {},
          risk: "read",
          category: "orders",
        },
      },
      {
        key: "OPTIONS /orders",
        name: "options_orders",
        description: "Options.",
        method: "OPTIONS",
        path: "/orders",
        risk: "read",
        category: null,
        compatible: false,
        warnings: [
          {
            path: ["options"],
            message: "HTTP method OPTIONS is not supported",
          },
        ],
        operation: null,
      },
    ],
    warnings: [{ path: ["servers"], message: "No servers declared" }],
    imported: [],
  };
  const appliedSpec = spec();
  const appliedDetail = detail({
    ...appliedSpec,
    sources: [
      {
        ...appliedSpec.sources[0]!,
        ...(appliedSpec.sources[0]?.type === "api"
          ? {
              operations: [
                ...appliedSpec.sources[0].operations,
                {
                  name: "list_orders",
                  description: "List orders.",
                  method: "GET" as const,
                  path: "/orders",
                  parameters: {},
                  fixed: { query: {} },
                  response: {},
                  risk: "read" as const,
                  trust: "untrusted" as const,
                  category: "orders",
                },
              ],
            }
          : {}),
      },
    ],
  });
  mocks.importDocument
    .mockResolvedValueOnce(previewResult)
    .mockResolvedValueOnce({
      ...previewResult,
      detail: appliedDetail,
      imported: ["GET /orders"],
    });

  render(
    <Harness
      initial={toDraft(spec()).sources}
      selected="0:0"
      onImported={onImported}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Import OpenAPI" }));
  const dialog = await screen.findByRole("dialog", { name: "Import OpenAPI" });

  const paste = within(dialog).getByLabelText("OpenAPI JSON");
  fireEvent.change(paste, { target: { value: "{bad" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Inspect" }));
  expect(
    await within(dialog).findByText("Enter a valid OpenAPI JSON document."),
  ).toBeInTheDocument();
  expect(mocks.importDocument).not.toHaveBeenCalled();

  const document = {
    openapi: "3.0.0",
    info: { title: "Orders", version: "1.0" },
    paths: {},
  };
  fireEvent.change(paste, { target: { value: JSON.stringify(document) } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Inspect" }));
  await waitFor(() => expect(mocks.importDocument).toHaveBeenCalledTimes(1));
  expect(mocks.importDocument).toHaveBeenCalledWith(TOOLBOX_ID, { document });

  expect(await within(dialog).findByText("Orders")).toBeInTheDocument();
  expect(within(dialog).getByText("Document warnings")).toBeInTheDocument();
  expect(within(dialog).getByText(/No servers declared/)).toBeInTheDocument();
  const compatible = within(dialog).getByRole("checkbox", {
    name: /GET \/orders \(list_orders\)/,
  });
  expect(compatible).toBeChecked();
  const incompatible = within(dialog).getByRole("checkbox", {
    name: /OPTIONS \/orders \(options_orders\)/,
  });
  expect(incompatible).toBeDisabled();
  expect(within(dialog).getByText("Incompatible")).toBeInTheDocument();

  fireEvent.click(compatible);
  expect(
    within(dialog).getByRole("button", { name: "Add selected" }),
  ).toBeDisabled();
  fireEvent.click(compatible);
  fireEvent.click(within(dialog).getByRole("button", { name: "Add selected" }));
  await waitFor(() => expect(mocks.importDocument).toHaveBeenCalledTimes(2));
  expect(mocks.importDocument).toHaveBeenLastCalledWith(TOOLBOX_ID, {
    document,
    operations: ["GET /orders"],
    expectedDraftVersion: 3,
  });
  expect(
    await within(dialog).findByText("Import complete"),
  ).toBeInTheDocument();
  expect(onImported).toHaveBeenCalledWith(appliedDetail);
  fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Import OpenAPI" })).toBeNull(),
  );
});

it("maps import failures and conflicts in the wizard", async () => {
  const onConflict = vi.fn();
  const current = detail();
  mocks.importDocument
    .mockRejectedValueOnce(new Client.Error(400, "document: Unsupported"))
    .mockResolvedValueOnce({
      detail: current,
      info: { title: "Orders", version: "1.0", baseUrl: null },
      operations: [
        {
          key: "GET /orders",
          name: "list_orders",
          description: "List orders.",
          method: "GET",
          path: "/orders",
          risk: "read",
          category: null,
          compatible: true,
          warnings: [],
          operation: {
            name: "list_orders",
            description: "List orders.",
            method: "GET",
            path: "/orders",
            parameters: {},
            fixed: { query: {} },
            response: {},
            risk: "read",
          },
        },
      ],
      warnings: [],
      imported: [],
    })
    .mockRejectedValueOnce(
      new Client.Error(
        409,
        "Conflict",
        [{ path: ["expectedDraftVersion"], message: "Stale" }],
        current,
      ),
    );

  render(
    <Harness
      initial={toDraft(spec()).sources}
      selected="0:0"
      onConflict={onConflict}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Import OpenAPI" }));
  const dialog = await screen.findByRole("dialog", { name: "Import OpenAPI" });
  const paste = within(dialog).getByLabelText("OpenAPI JSON");
  fireEvent.change(paste, {
    target: { value: JSON.stringify({ openapi: "3.0.0", paths: {} }) },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Inspect" }));
  expect(
    await within(dialog).findByText("document: Unsupported"),
  ).toBeInTheDocument();

  fireEvent.click(within(dialog).getByRole("button", { name: "Inspect" }));
  await waitFor(() =>
    expect(
      within(dialog).getByRole("checkbox", {
        name: /GET \/orders \(list_orders\)/,
      }),
    ).toBeInTheDocument(),
  );
  fireEvent.click(within(dialog).getByRole("button", { name: "Add selected" }));
  await waitFor(() => expect(onConflict).toHaveBeenCalledTimes(1));
  expect(onConflict.mock.calls[0]?.[0]).toMatchObject({
    fields: [{ path: ["expectedDraftVersion"] }],
    current: { draftVersion: 3 },
  });
  expect(
    await within(dialog).findByText(
      "The toolbox changed on the server. Reload the latest version before importing again.",
    ),
  ).toBeInTheDocument();
});

it("disables operation editing and import when read-only or dirty", () => {
  render(
    <Harness initial={toDraft(spec()).sources} selected="0:0" readOnly dirty />,
  );
  expect(screen.getByRole("button", { name: "Add operation" })).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Remove operation get_order" }),
  ).toBeDisabled();
  expect(screen.getByLabelText(/^Name(?! \d)/)).toHaveAttribute("readonly");
  expect(screen.getByRole("button", { name: "Import OpenAPI" })).toBeDisabled();
});

it("shows compiled OpenAPI operations read-only with an overlay curation hint", () => {
  const openapiSpec = Toolbox.Spec.parse({
    name: "catalog",
    description: "Catalog.",
    category: "items",
    prefix: "catalog",
    enabled: true,
    sources: [
      {
        type: "openapi",
        id: "catalog-openapi",
        name: "Catalog API",
        baseUrl: "https://catalog.example",
        document: {
          fileID: "fil_01900000-0000-7000-8000-000000000010",
          hash: "a".repeat(64),
        },
        operations: [
          {
            name: "browse_items",
            description: "List items.",
            method: "GET",
            path: "/items",
            risk: "read",
          },
        ],
      },
    ],
  });
  render(<Harness initial={toDraft(openapiSpec).sources} selected="0:0" />);
  expect(
    screen.getByText(/compiled from the document and its overlay/),
  ).toBeInTheDocument();
  expect(screen.getByLabelText(/^Name(?! \d)/)).toHaveAttribute("readonly");
  expect(screen.getByRole("button", { name: "Add operation" })).toBeDisabled();
  expect(
    screen.getByRole("button", { name: /Remove operation browse_items/ }),
  ).toBeDisabled();
});

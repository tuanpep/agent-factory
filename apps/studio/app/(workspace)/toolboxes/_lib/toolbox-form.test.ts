import { Client } from "@xone/contracts/client";
import { Toolbox } from "@xone/contracts/toolbox";
import { expect, it } from "vitest";

import {
  afterDraftSave,
  afterPublishedChange,
  apiOperationEntries,
  apiSourceEntries,
  argumentsFromForm,
  bindRecord,
  bindRows,
  conflictFromFailure,
  disallowedEnvReferences,
  emptyDraft,
  fixedQueryPairs,
  fixedQueryText,
  flatParameters,
  formatOperationSelection,
  hasOperationIssues,
  headersFromRows,
  headerEnvReferences,
  importedOperation,
  initialTestInputs,
  newApiSource,
  newMcpSource,
  newNativeSource,
  newOperation,
  operationIssues,
  operationIssuesOnly,
  parseJsonText,
  parseOperationSelection,
  parseTestArguments,
  permissionDefault,
  testFingerprint,
  toDraft,
  toInput,
  type OperationDraft,
  type ParameterRow,
} from "./toolbox-form";

const invalidOperation: OperationDraft = {
  name: "get_item",
  title: "",
  description: "Look up one item.",
  method: "GET",
  path: "/items/{id}",
  parameters: "[1]",
  bind: [],
  fixedQuery: "nope",
  select: "",
  maxBytes: "",
  outputSchema: "",
  outputSelect: "",
  examples: "",
  idempotent: undefined,
  deprecated: undefined,
  risk: "read",
  category: "",
};

const multiSpec = Toolbox.Spec.parse({
  name: "orders",
  description: "Read orders and files.",
  category: "travel",
  prefix: "orders",
  enabled: true,
  sources: [
    {
      type: "api",
      id: "orders-api",
      name: "Orders API",
      baseUrl: "https://orders.example/api",
      credentials: [
        {
          secret: "ORDERS_TOKEN",
          header: "Authorization",
          prefix: "Bearer ",
          host: "orders.example",
          scheme: "https",
        },
      ],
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
            properties: { id: { type: "string", description: "Order ID" } },
          },
          fixed: { query: { expand: "items" } },
          response: { select: ["id", "status"], maxBytes: 1000 },
          risk: "read",
          category: "orders",
        },
        {
          name: "list_orders",
          description: "List orders.",
          method: "GET",
          path: "/orders",
          risk: "read",
        },
      ],
    },
    {
      type: "native",
      id: "core",
      name: "Core tools",
      tools: ["read_file", "get_current_time"],
      allowHosts: ["api.example.com"],
    },
  ],
});

const detail = (
  draftVersion: number,
  publishedVersion: number | null,
): Toolbox.Detail => ({
  id: "tbx_00000000-0000-7000-8000-000000000001",
  spec: multiSpec,
  draftVersion,
  draftHash: "a".repeat(64),
  publishedVersion,
  publishedHash: publishedVersion === null ? null : "b".repeat(64),
  publishedAt: null,
  lastTest: null,
  ownerID: null,
  ownerName: null,
  reviewState: null,
  review: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

it("round-trips every source, credential, limit and operation unchanged", () => {
  const result = toInput(toDraft(multiSpec));
  expect(result).toEqual({ input: multiSpec });
});

it("round-trips auth schemes and reports auth validation issues", () => {
  const authed = Toolbox.Spec.parse({
    ...multiSpec,
    auth: [
      {
        id: "orders_key",
        type: "apiKey",
        in: "query",
        name: "api_key",
        hosts: ["api.orders.example.com"],
        scheme: "https",
      },
      {
        id: "orders_bearer",
        type: "bearer",
        hosts: ["api.orders.example.com:8443"],
        scheme: "https",
      },
      {
        id: "orders_oauth",
        type: "oauth2",
        flow: "authorizationCode",
        authorizationUrl: "https://auth.orders.example.com/authorize",
        tokenUrl: "https://auth.orders.example.com/token",
        scopes: ["orders.read"],
        hosts: ["api.orders.example.com"],
        scheme: "https",
      },
      {
        id: "orders_client",
        type: "oauth2",
        flow: "clientCredentials",
        tokenUrl: "https://auth.orders.example.com/token",
        scopes: [],
        hosts: ["api.orders.example.com"],
        scheme: "https",
      },
    ],
  });
  expect(toInput(toDraft(authed))).toEqual({ input: authed });

  const draft = toDraft(authed);
  const result = toInput({
    ...draft,
    auth: draft.auth.map((scheme, index) =>
      index === 0
        ? { ...scheme, id: "Bad ID", hosts: ["*.orders.example"], name: "" }
        : index === 2
          ? { ...scheme, tokenUrl: "http://auth.orders.example/token" }
          : scheme,
    ),
  });
  expect(result).toHaveProperty("issues");
  if (!("issues" in result)) return;
  expect(result.issues).toHaveProperty("auth.0.id");
  expect(result.issues).toHaveProperty("auth.0.hosts.0");
  expect(result.issues).toHaveProperty("auth.0.name");
  expect(result.issues).toHaveProperty("auth.2.tokenUrl");
});

it("keeps saved test cases through a draft round trip and can clear them", () => {
  const withTests = Toolbox.Spec.parse({
    ...multiSpec,
    tests: [
      {
        operation: "get_order",
        arguments: { id: "42" },
        assertions: [{ status: "2xx" }, { path: "$.status", equals: "paid" }],
      },
    ],
  });
  const draft = toDraft(withTests);
  expect(draft.tests).toEqual(withTests.tests);
  expect(toInput(draft)).toEqual({ input: withTests });
  expect(toInput({ ...draft, tests: [] })).toMatchObject({
    input: { tests: [] },
  });
});

it("keeps all sources and operations when editing general fields", () => {
  const draft = toDraft(multiSpec);
  const first = draft.sources[0];
  if (!first || first.type !== "api") throw new Error("Expected API source");
  const result = toInput({
    ...draft,
    description: "Edited.",
    enabled: false,
    sources: draft.sources.map((source, index) =>
      index === 0 && source.type === "api"
        ? {
            ...source,
            baseUrl: "https://new.example/api",
            credentials: source.credentials.map((credential) => ({
              ...credential,
              prefix: "Token ",
            })),
          }
        : source,
    ),
  });
  expect(result).toHaveProperty("input");
  if (!("input" in result)) return;
  expect(result.input.description).toBe("Edited.");
  expect(result.input.enabled).toBe(false);
  expect(result.input.sources).toHaveLength(2);
  const api = result.input.sources[0];
  const native = result.input.sources[1];
  if (!api || api.type !== "api" || !native || native.type !== "native")
    throw new Error("Expected API and native sources");
  expect(api.baseUrl).toBe("https://new.example/api");
  expect(api.credentials[0]?.prefix).toBe("Token ");
  expect(api.operations).toEqual(
    multiSpec.sources[0]!.type === "api"
      ? multiSpec.sources[0]!.operations
      : [],
  );
  expect(native).toEqual(multiSpec.sources[1]);
});

it("adds occupied source IDs with a unique suffix", () => {
  expect(newApiSource().id).toBe("api");
  expect(newApiSource(["api"]).id).toBe("api-2");
  expect(newApiSource(["api", "api-2"]).id).toBe("api-3");
  expect(newNativeSource(["core"]).id).toBe("core-2");
  const draft = emptyDraft();
  expect(draft.sources).toHaveLength(1);
  expect(draft.sources[0]?.type).toBe("api");
});

it("reports validation issues at dotted source paths", () => {
  const result = toInput({
    ...emptyDraft(),
    name: "orders",
    prefix: "Bad Prefix",
    sources: [
      {
        type: "api",
        id: "api",
        name: "",
        baseUrl: "",
        allowHosts: [""],
        credentials: [
          {
            secret: "bad",
            header: "bad header",
            prefix: "",
            host: "",
            scheme: "https",
          },
        ],
        timeoutMs: "abc",
        maxRequestBytes: 1024,
        maxResponseBytes: 2048,
        maxRedirects: 2,
        retries: 1,
        rateLimitPerMinute: 10,
        operations: [invalidOperation],
      },
    ],
  });
  expect(result).toHaveProperty("issues");
  if (!("issues" in result)) return;
  expect(result.issues).toHaveProperty("prefix");
  expect(result.issues).toHaveProperty("sources.0.name");
  expect(result.issues).toHaveProperty("sources.0.baseUrl");
  expect(result.issues).toHaveProperty("sources.0.allowHosts.0");
  expect(result.issues).toHaveProperty("sources.0.credentials.0.secret");
  expect(result.issues).toHaveProperty("sources.0.credentials.0.header");
  expect(result.issues).toHaveProperty("sources.0.credentials.0.host");
  expect(result.issues).toHaveProperty("sources.0.limits.timeoutMs");
  expect(result.issues["sources.0.operations.0.parameters"]).toBe(
    "Enter a JSON object.",
  );
  expect(result.issues["sources.0.operations.0.fixed.query"]).toBe(
    "Enter a JSON object.",
  );
});

it("reports issues on later sources without touching earlier ones", () => {
  const draft = toDraft(multiSpec);
  const result = toInput({
    ...draft,
    sources: draft.sources.map((source, index) =>
      index === 1 && source.type === "native"
        ? { ...source, name: "", tools: ["not_a_tool" as Toolbox.NativeTool] }
        : source,
    ),
  });
  expect(result).toHaveProperty("issues");
  if (!("issues" in result)) return;
  expect(result.issues).toHaveProperty("sources.1.name");
  expect(result.issues).toHaveProperty("sources.1.tools.0");
  expect(result.issues).not.toHaveProperty("sources.0.baseUrl");
});

it("builds a form row for an imported operation", () => {
  const operation = Toolbox.HttpOperation.parse({
    name: "list_orders",
    description: "List orders.",
    method: "GET",
    path: "/orders",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: [],
      properties: { status: { type: "string" } },
    },
    fixed: { query: { limit: "10" } },
    response: { select: ["id", "status"], maxBytes: 500 },
    risk: "read",
    category: "orders",
  });
  const row = importedOperation(operation);
  expect(row).toMatchObject({
    name: "list_orders",
    description: "List orders.",
    method: "GET",
    path: "/orders",
    select: "id, status",
    maxBytes: 500,
    risk: "read",
    category: "orders",
  });
  expect(JSON.parse(row.parameters)).toEqual(operation.parameters);
  expect(JSON.parse(row.fixedQuery)).toEqual({ limit: "10" });
});

it("derives the default permission action from risk", () => {
  expect(permissionDefault("read")).toBe("allow");
  expect(permissionDefault("write")).toBe("ask");
  expect(permissionDefault("destructive")).toBe("ask");
});

it("invalidates a pending test confirmation when draft, risk or arguments change", () => {
  const draft = toDraft(multiSpec);
  const base = testFingerprint(draft, "get_order", '{"id":"1"}');
  expect(testFingerprint(draft, "get_order", '{"id":"2"}')).not.toBe(base);
  expect(testFingerprint(draft, "get_order", '{"id":"1"}')).toBe(base);
  const changed = {
    ...draft,
    description: "Edited.",
  };
  expect(testFingerprint(changed, "get_order", '{"id":"1"}')).not.toBe(base);
});

it("reads typed conflict fields and current state from a failed request", () => {
  const current = detail(3, 2);
  const cause = new Client.Error(
    409,
    "Conflict on save",
    [{ path: ["expectedDraftVersion"], message: "Draft is at version 3" }],
    current,
  );
  const conflict = conflictFromFailure(cause);
  expect(conflict).toMatchObject({
    fields: [{ path: ["expectedDraftVersion"] }],
    current: { draftVersion: 3, publishedVersion: 2 },
  });
  expect(conflict?.current.spec).toEqual(multiSpec);
  expect(conflictFromFailure(new Error("network"))).toBeUndefined();
  expect(
    conflictFromFailure(
      new Client.Error(400, "Invalid", [
        { path: ["name"], message: "Required" },
      ]),
    ),
  ).toBeUndefined();
  expect(
    conflictFromFailure(new Client.Error(409, "Conflict", [], { nope: true })),
  ).toBeUndefined();
});

it("creates unique operation names and indexes API operations across sources", () => {
  const first = newOperation([]);
  expect(first.name).toBe("get_item");
  const second = newOperation([first]);
  expect(second.name).toBe("get_item_2");
  expect(newOperation([first, second]).name).toBe("get_item_3");

  const sources = toDraft(multiSpec).sources;
  expect(apiSourceEntries(sources).map((entry) => entry.index)).toEqual([0]);
  const operations = apiOperationEntries(sources);
  expect(operations).toHaveLength(2);
  expect(operations[0]).toMatchObject({
    index: 0,
    operationIndex: 0,
    operation: { name: "get_order" },
  });
  expect(operations[1]?.operation.name).toBe("list_orders");
});

it("reads flat parameter rows and falls back to JSON for other schemas", () => {
  expect(flatParameters(undefined)).toEqual([]);
  expect(
    flatParameters({
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: {
        id: { type: "string", description: "Item ID" },
        limit: { type: "integer" },
      },
    }),
  ).toEqual([
    { name: "id", type: "string", required: true, description: "Item ID" },
    { name: "limit", type: "integer", required: false, description: "" },
  ]);
  expect(
    flatParameters({
      type: "object",
      properties: { filter: { type: "object", properties: {} } },
    }),
  ).toBeUndefined();
  expect(
    flatParameters({
      type: "object",
      properties: { status: { type: "string", enum: ["open"] } },
    }),
  ).toBeUndefined();
  expect(flatParameters([1])).toBeUndefined();
  expect(parseJsonText("[1]")).toEqual({ ok: true, value: [1] });
  expect(parseJsonText("nope")).toEqual({ ok: false, error: "json" });
});

it("converts fixed query pairs to JSON and falls back for non-pair objects", () => {
  expect(fixedQueryPairs("")).toEqual([]);
  expect(fixedQueryPairs('{"limit":"10","expand":"items"}')).toEqual([
    { key: "limit", value: "10" },
    { key: "expand", value: "items" },
  ]);
  expect(fixedQueryPairs("nope")).toBeUndefined();
  expect(fixedQueryPairs('{"nested":{"a":1}}')).toBeUndefined();
  expect(fixedQueryPairs("[1]")).toBeUndefined();
  expect(
    fixedQueryText([
      { key: " limit ", value: "10" },
      { key: "", value: "ignored" },
    ]),
  ).toBe('{\n  "limit": "10"\n}');
});

it("converts structured test arguments and reports issue codes", () => {
  const params: ParameterRow[] = [
    { name: "id", type: "string", required: true, description: "" },
    { name: "limit", type: "integer", required: false, description: "" },
    { name: "price", type: "number", required: false, description: "" },
    { name: "active", type: "boolean", required: true, description: "" },
  ];
  expect(initialTestInputs(params)).toEqual({
    id: "",
    limit: "",
    price: "",
    active: "false",
  });
  expect(
    argumentsFromForm(params, {
      id: "a1",
      limit: "5",
      price: "1.5",
      active: "true",
    }),
  ).toEqual({
    arguments: { id: "a1", limit: 5, price: 1.5, active: true },
  });
  expect(
    argumentsFromForm(params, { id: "", limit: "1.5", price: "x", active: "" }),
  ).toEqual({
    issues: {
      id: "required",
      limit: "integer",
      price: "number",
      active: "required",
    },
  });
});

it("parses JSON-mode test arguments as an object", () => {
  expect(parseTestArguments("")).toEqual({ arguments: {} });
  expect(parseTestArguments('{"id":"1"}')).toEqual({
    arguments: { id: "1" },
  });
  expect(parseTestArguments("nope")).toEqual({ error: "json" });
  expect(parseTestArguments("[1]")).toEqual({ error: "object" });
  expect(parseTestArguments('"text"')).toEqual({ error: "object" });
});

it("remaps operation issues for inline errors and tab summaries", () => {
  const issues = {
    name: "Bad name",
    "sources.0.baseUrl": "Bad URL",
    "sources.0.operations.1": "Bad operation",
    "sources.0.operations.1.path": "Bad path",
    "sources.0.operations.1.fixed.query": "Bad query",
    "sources.0.operations.1.response.maxBytes": "Too big",
    "sources.1.operations.0.name": "Other source",
  };
  expect(operationIssues(issues, 0, 1)).toEqual({
    "": "Bad operation",
    path: "Bad path",
    "fixed.query": "Bad query",
    "response.maxBytes": "Too big",
  });
  expect(hasOperationIssues(issues, 0, 0)).toBe(false);
  expect(hasOperationIssues(issues, 0, 1)).toBe(true);
  expect(hasOperationIssues(issues, 1, 0)).toBe(true);
  expect(operationIssuesOnly(issues)).toEqual({
    "sources.0.operations.1": "Bad operation",
    "sources.0.operations.1.path": "Bad path",
    "sources.0.operations.1.fixed.query": "Bad query",
    "sources.0.operations.1.response.maxBytes": "Too big",
    "sources.1.operations.0.name": "Other source",
  });
});

it("parses and formats operation selection URL values", () => {
  expect(parseOperationSelection("0:2")).toEqual({ source: 0, operation: 2 });
  expect(parseOperationSelection("10:0")).toEqual({ source: 10, operation: 0 });
  expect(parseOperationSelection("1")).toBeUndefined();
  expect(parseOperationSelection("a:b")).toBeUndefined();
  expect(parseOperationSelection("-1:0")).toBeUndefined();
  expect(parseOperationSelection("")).toBeUndefined();
  expect(parseOperationSelection(null)).toBeUndefined();
  expect(formatOperationSelection({ source: 1, operation: 3 })).toBe("1:3");
});

it("tracks the fresh draft while keeping the published version the editor loaded", () => {
  const loaded = { draftVersion: 1, publishedVersion: null };
  const afterValidate = afterDraftSave(loaded, detail(1, null));
  expect(afterValidate).toEqual({ draftVersion: 1, publishedVersion: null });
  expect(afterDraftSave(afterValidate, detail(2, null))).toEqual({
    draftVersion: 2,
    publishedVersion: null,
  });
  // A dirty draft save response may include a newer publishedVersion from another client; keep the loaded one.
  const stale = afterDraftSave(loaded, detail(1, 3));
  expect(stale).toEqual({ draftVersion: 1, publishedVersion: null });
  expect(afterPublishedChange(stale, detail(1, 4))).toEqual({
    draftVersion: 1,
    publishedVersion: 4,
  });
});

it("round-trips operation v2 fields including bindings, output, examples and flags", () => {
  const spec = Toolbox.Spec.parse({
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
        operations: [
          {
            name: "get_order",
            title: "Get order",
            description: "Look up one order.",
            method: "GET",
            path: "/orders/{id}",
            parameters: {
              type: "object",
              additionalProperties: false,
              required: ["id"],
              properties: {
                id: { type: "string" },
                expand: { type: "string" },
              },
            },
            bind: {
              id: "path",
              expand: { in: "query", style: "form", explode: false },
            },
            fixed: { query: {} },
            response: {},
            output: {
              schema: {
                type: "object",
                properties: { id: { type: "string" } },
              },
              select: ["id", "items[*].sku"],
            },
            examples: [{ arguments: { id: "ord_1" } }],
            risk: "read",
            idempotent: true,
            lookup: {
              path: "/orders",
              query: { key: "{idempotencyKey}" },
              items: "items",
              match: "key",
              reference: "id",
            },
            deprecated: false,
          },
        ],
      },
    ],
  });
  const draft = toDraft(spec);
  const api = draft.sources[0];
  if (!api || api.type !== "api") throw new Error("Expected API source");
  const row = api.operations[0]!;
  expect(row.title).toBe("Get order");
  expect(row.bind).toEqual([
    {
      argument: "id",
      location: "path",
      name: "",
      pointer: "",
      style: "default",
      explode: "default",
    },
    {
      argument: "expand",
      location: "query",
      name: "",
      pointer: "",
      style: "form",
      explode: "false",
    },
  ]);
  expect(row.outputSelect).toBe("id, items[*].sku");
  expect(row.idempotent).toBe(true);
  expect(row.deprecated).toBe(false);
  expect(toInput(draft)).toEqual({ input: spec });
});

it("reports local output schema and examples JSON issues and ignores blank bindings", () => {
  const draft = toDraft(
    Toolbox.Spec.parse({
      name: "orders",
      prefix: "orders",
      sources: [
        {
          type: "api",
          id: "api",
          name: "API",
          baseUrl: "https://orders.example",
          operations: [
            {
              name: "get_order",
              description: "Read one order.",
              method: "GET",
              path: "/orders",
              risk: "read",
            },
          ],
        },
      ],
    }),
  );
  const source = draft.sources[0];
  if (!source || source.type !== "api") throw new Error("Expected API source");
  const operation = source.operations[0]!;
  operation.bind = [
    {
      argument: "",
      location: "query",
      name: "",
      pointer: "",
      style: "default",
      explode: "default",
    },
  ];
  operation.outputSchema = "{bad";
  operation.examples = "not json";
  const result = toInput(draft);
  expect(result).toHaveProperty("issues");
  if (!("issues" in result)) return;
  expect(result.issues["sources.0.operations.0.output.schema"]).toBe(
    "Enter a JSON object.",
  );
  expect(result.issues["sources.0.operations.0.examples"]).toBe(
    "Enter valid JSON.",
  );
});

it("encodes shorthand and explicit bindings from rows", () => {
  const rows = bindRows({
    id: "path",
    expand: { in: "query", name: "expand", style: "form", explode: false },
  });
  expect(bindRecord(rows)).toEqual({
    id: "path",
    expand: { in: "query", name: "expand", style: "form", explode: false },
  });
  expect(bindRecord([])).toEqual({});
});

it("round-trips an openapi source with document and overlay curation", () => {
  const spec = Toolbox.Spec.parse({
    name: "catalog",
    prefix: "catalog",
    sources: [
      {
        type: "openapi",
        id: "catalog-openapi",
        name: "Catalog API",
        baseUrl: "https://catalog.example",
        allowHosts: ["catalog.example"],
        document: {
          fileID: "fil_01900000-0000-7000-8000-000000000010",
          hash: "a".repeat(64),
        },
        overlay: {
          overlay: "1.0.0",
          actions: [
            {
              target: "$.paths['/items'].get",
              update: {
                "x-xone-name": "browse_items",
                "x-xone-include": true,
                "x-xone-select": ["id"],
              },
            },
          ],
        },
        operations: [
          {
            name: "browse_items",
            description: "List items.",
            method: "GET",
            path: "/items",
            response: { select: ["id"] },
            risk: "read",
          },
        ],
      },
    ],
  });
  const draft = toDraft(spec);
  expect(draft.sources[0]?.type).toBe("openapi");
  expect(toInput(draft)).toEqual({ input: spec });
});

it("round-trips an MCP source with URL, headers and tool allowlist", () => {
  const spec = Toolbox.Spec.parse({
    name: "mcp-tools",
    description: "MCP server tools.",
    category: "common",
    prefix: "echo",
    enabled: true,
    sources: [
      {
        type: "mcp",
        id: "mcp",
        name: "Echo MCP",
        transport: {
          type: "http",
          url: "https://mcp.example.test/rpc",
          headers: { Authorization: "Bearer ${env:ECHO_TOKEN}" },
        },
        tools: ["ping", "add"],
      },
    ],
  });
  const draft = toDraft(spec);
  expect(draft.sources).toEqual([
    {
      type: "mcp",
      id: "mcp",
      name: "Echo MCP",
      url: "https://mcp.example.test/rpc",
      headers: [{ key: "Authorization", value: "Bearer ${env:ECHO_TOKEN}" }],
      tools: ["ping", "add"],
    },
  ]);
  expect(toInput(draft)).toEqual({ input: spec });

  const allTools = Toolbox.Spec.parse({
    ...spec,
    sources: [
      {
        type: "mcp",
        transport: {
          type: "http",
          url: "https://mcp.example.test/rpc",
          headers: {},
        },
      },
    ],
  });
  expect(toInput(toDraft(allTools))).toEqual({ input: allTools });
  expect(toDraft(allTools).sources[0]).not.toHaveProperty("tools");

  const noTools = Toolbox.Spec.parse({
    ...allTools,
    sources: [
      {
        type: "mcp",
        transport: {
          type: "http",
          url: "https://mcp.example.test/rpc",
          headers: {},
        },
        tools: [],
      },
    ],
  });
  expect(toDraft(noTools).sources[0]).toHaveProperty("tools", []);
  expect(toInput(toDraft(noTools))).toEqual({ input: noTools });
});

it("reports MCP source validation issues and extracts header env references", () => {
  const result = toInput({
    ...emptyDraft(),
    name: "mcp-tools",
    prefix: "echo",
    sources: [
      {
        type: "mcp",
        id: "mcp",
        name: "",
        url: "not a url",
        headers: [
          { key: "Authorization", value: "Bearer ${env:ECHO_TOKEN}" },
          { key: "authorization", value: "duplicate" },
        ],
        tools: [""],
      },
    ],
  });
  expect(result).toHaveProperty("issues");
  if (!("issues" in result)) return;
  expect(result.issues).toHaveProperty("sources.0.name");
  expect(result.issues).toHaveProperty("sources.0.transport.url");
  expect(result.issues["sources.0.transport.headers"]).toBe(
    "Two headers have the same name.",
  );
});

it("parses header rows and finds header environment references", () => {
  expect(headersFromRows([])).toEqual({ headers: {} });
  expect(
    headersFromRows([
      { key: "Authorization", value: "Bearer ${env:ECHO_TOKEN}" },
      { key: " ", value: "" },
    ]),
  ).toEqual({
    headers: { Authorization: "Bearer ${env:ECHO_TOKEN}" },
  });
  expect(headersFromRows([{ key: "", value: "value" }])).toEqual({
    error: "emptyKey",
  });
  expect(
    headersFromRows([
      { key: "X-Test", value: "a" },
      { key: "x-test", value: "b" },
    ]),
  ).toEqual({ error: "duplicate" });
  expect(
    headerEnvReferences({
      Authorization: "Bearer ${env:ECHO_TOKEN}",
      "X-Other": "${env:SECOND} ${env:ECHO_TOKEN}",
    }),
  ).toEqual(["ECHO_TOKEN", "SECOND"]);
  expect(
    disallowedEnvReferences({ Authorization: "Bearer ${env:ECHO_TOKEN}" }, []),
  ).toEqual(["ECHO_TOKEN"]);
  expect(
    disallowedEnvReferences({ Authorization: "Bearer ${env:ECHO_TOKEN}" }, [
      "ECHO_TOKEN",
    ]),
  ).toEqual([]);
  expect(newMcpSource(["mcp"]).id).toBe("mcp-2");
});

import { Client } from "@xone/contracts/client";
import { Toolbox } from "@xone/contracts/toolbox";
import { expect, it } from "vitest";

import {
  afterDraftSave,
  afterPublishedChange,
  apiOperationEntries,
  apiSourceEntries,
  argumentsFromForm,
  conflictFromFailure,
  credentialTitle,
  emptyDraft,
  fixedQueryPairs,
  fixedQueryText,
  flatParameters,
  formatOperationSelection,
  hasOperationIssues,
  importedOperation,
  initialTestInputs,
  newApiSource,
  newNativeSource,
  newOperation,
  operationIssues,
  operationIssuesOnly,
  parseJsonText,
  parseOperationSelection,
  parseTestArguments,
  permissionDefault,
  removeSource,
  testDisabledReasonKey,
  testFingerprint,
  toDraft,
  toInput,
  updateApiSource,
  updateNativeSource,
  type OperationDraft,
  type ParameterRow,
} from "./toolbox-form";

const invalidOperation: OperationDraft = {
  name: "get_item",
  description: "Look up one item.",
  method: "GET",
  path: "/items/{id}",
  parameters: "[1]",
  fixedQuery: "nope",
  select: "",
  maxBytes: "",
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

it("updates and removes draft sources by index", () => {
  const api = newApiSource();
  const native = newNativeSource();
  const sources = [api, native];
  const updatedApi = updateApiSource(sources, 0, { baseUrl: "https://x.test" });
  expect(updatedApi[0]).toMatchObject({
    type: "api",
    baseUrl: "https://x.test",
  });
  expect(updatedApi[1]).toBe(native);
  const updatedNative = updateNativeSource(updatedApi, 1, { name: "Local" });
  expect(updatedNative[1]).toMatchObject({ type: "native", name: "Local" });
  expect(removeSource(updatedNative, 0)).toEqual([updatedNative[1]]);
});

it("titles credential cards from the secret, header and host", () => {
  const t = (key: string, values?: Record<string, string | number>) =>
    key === "credentials.untitled"
      ? `untitled ${values?.count}`
      : key === "credentials.unsetHost"
        ? "unset host"
        : key;
  expect(
    credentialTitle(
      {
        secret: "TOKEN",
        header: "Authorization",
        prefix: "Bearer ",
        host: "api.test",
        scheme: "https",
      },
      0,
      t,
    ),
  ).toBe("TOKEN → Authorization @ api.test");
  expect(
    credentialTitle(
      {
        secret: "",
        header: "",
        prefix: "",
        host: "",
        scheme: "https",
      },
      2,
      t,
    ),
  ).toBe("untitled 3 → ? @ unset host");
});

it("picks the test panel disabled reason in priority order", () => {
  expect(
    testDisabledReasonKey({
      toolboxID: undefined,
      canManage: true,
      dirty: false,
      hasOperations: true,
    }),
  ).toBe("test.saveFirst");
  expect(
    testDisabledReasonKey({
      toolboxID: "tbx_1",
      canManage: false,
      dirty: true,
      hasOperations: true,
    }),
  ).toBe("editor.ownerHint");
  expect(
    testDisabledReasonKey({
      toolboxID: "tbx_1",
      canManage: true,
      dirty: true,
      hasOperations: true,
    }),
  ).toBe("test.saveFirst");
  expect(
    testDisabledReasonKey({
      toolboxID: "tbx_1",
      canManage: true,
      dirty: false,
      hasOperations: false,
    }),
  ).toBe("test.noOperations");
  expect(
    testDisabledReasonKey({
      toolboxID: "tbx_1",
      canManage: true,
      dirty: false,
      hasOperations: true,
    }),
  ).toBeUndefined();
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

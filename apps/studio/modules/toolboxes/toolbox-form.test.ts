import { Toolbox } from "@xone/contracts/toolbox";
import { expect, it } from "vitest";

import {
  afterDraftSave,
  afterPublishedChange,
  conflictFromFailure,
  emptyDraft,
  importedOperation,
  permissionDefault,
  testFingerprint,
  toDraft,
  toInput,
} from "./toolbox-form";

const spec = Toolbox.Spec.parse({
  name: "orders",
  description: "Read orders.",
  category: "travel",
  prefix: "orders",
  enabled: true,
  sources: [
    {
      type: "api",
      id: "api",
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
      ],
    },
  ],
});

it("saves an untouched stored toolbox unchanged", () => {
  expect(toInput(toDraft(spec))).toEqual({ input: spec });
});

it("round-trips operation categories and omits an empty category", () => {
  const draft = toDraft(spec);
  expect(draft.operations[0]?.category).toBe("orders");
  const cleared = {
    ...draft,
    operations: draft.operations.map((operation) => ({
      ...operation,
      category: "  ",
    })),
  };
  const result = toInput(cleared);
  expect(result).toHaveProperty("input");
  if ("input" in result) {
    const source = result.input.sources[0]!;
    if (source.type !== "api") throw new Error("Expected an API source");
    expect(source.operations[0]?.category).toBeUndefined();
  }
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
  const result = toInput({
    ...emptyDraft(),
    name: "orders",
    prefix: "orders",
    baseUrl: "https://orders.example",
    operations: [row],
  });
  expect(result).toMatchObject({
    input: {
      sources: [
        {
          operations: [
            {
              name: "list_orders",
              fixed: { query: { limit: "10" } },
              response: { select: ["id", "status"], maxBytes: 500 },
              category: "orders",
            },
          ],
        },
      ],
    },
  });
});

it("keeps a non-default source ID through edit, save and publish input", () => {
  const source = Toolbox.Spec.parse({
    ...spec,
    sources: [{ ...spec.sources[0]!, id: "orders-api" }],
  });
  const draft = toDraft(source);
  expect(draft.sourceID).toBe("orders-api");
  expect(toInput({ ...draft, description: "Edited." })).toMatchObject({
    input: { description: "Edited.", sources: [{ id: "orders-api" }] },
  });
});

it("round-trips a native source through the draft form", () => {
  const native = Toolbox.Spec.parse({
    name: "core",
    description: "Core tools.",
    category: "common",
    prefix: "core",
    enabled: true,
    sources: [
      {
        type: "native",
        id: "core",
        name: "Core tools",
        tools: ["read_file", "get_current_time"],
        allowHosts: ["api.example.com"],
      },
    ],
  });
  const draft = toDraft(native);
  expect(draft).toMatchObject({
    sourceType: "native",
    sourceID: "core",
    sourceName: "Core tools",
    nativeTools: ["read_file", "get_current_time"],
    allowHosts: "api.example.com",
  });
  expect(toInput(draft)).toEqual({ input: native });
});

it("rejects an unknown native tool name through the contracts schema", () => {
  const found = toInput({
    ...emptyDraft(),
    name: "core",
    prefix: "core",
    sourceType: "native",
    sourceID: "core",
    sourceName: "Core tools",
    nativeTools: ["not_a_tool" as Toolbox.NativeTool],
  });
  expect(found).toHaveProperty("issues");
});

it("reports invalid JSON and a bad prefix through the contracts schema", () => {
  const draft = {
    ...emptyDraft(),
    name: "orders",
    prefix: "Bad Prefix",
    operations: [
      { ...emptyDraft().operations[0]!, parameters: "[1]", fixedQuery: "nope" },
    ],
  };
  const result = toInput(draft);
  expect(result).toHaveProperty("issues");
  if ("issues" in result) {
    expect(result.issues["sources.0.operations.0.parameters"]).toBe(
      "Enter a JSON object.",
    );
    expect(result.issues["sources.0.operations.0.fixed.query"]).toBe(
      "Enter a JSON object.",
    );
    expect(result.issues).toHaveProperty("prefix");
  }
});

it("derives the default permission action from risk", () => {
  expect(permissionDefault("read")).toBe("allow");
  expect(permissionDefault("write")).toBe("ask");
  expect(permissionDefault("destructive")).toBe("ask");
});

it("invalidates a pending test confirmation when draft, risk or arguments change", () => {
  const draft = toDraft(spec);
  const base = testFingerprint(draft, "get_order", '{"id":"1"}');
  expect(testFingerprint(draft, "get_order", '{"id":"2"}')).not.toBe(base);
  expect(testFingerprint(draft, "get_order", '{"id":"1"}')).toBe(base);
  const changedRisk = {
    ...draft,
    operations: draft.operations.map((operation) => ({
      ...operation,
      risk: "write" as const,
    })),
  };
  expect(testFingerprint(changedRisk, "get_order", '{"id":"1"}')).not.toBe(
    base,
  );
});

it("reads typed conflict fields and current state from a failed request", () => {
  const detail = {
    id: "tbx_00000000-0000-7000-8000-000000000001",
    spec,
    draftVersion: 3,
    draftHash: "a".repeat(64),
    publishedVersion: 2,
    publishedHash: "b".repeat(64),
    publishedAt: null,
    lastTest: null,
    ownerID: null,
    ownerName: null,
    reviewState: null,
    review: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  const conflict = conflictFromFailure({
    status: 409,
    fields: [
      { path: ["expectedDraftVersion"], message: "Draft is at version 3" },
    ],
    current: detail,
  });
  expect(conflict).toMatchObject({
    fields: [{ path: ["expectedDraftVersion"] }],
    current: { draftVersion: 3, publishedVersion: 2 },
  });
  expect(conflictFromFailure(new Error("network"))).toBeUndefined();
});

it("tracks the fresh draft while keeping the published version the editor loaded", () => {
  const detail = (draftVersion: number, publishedVersion: number | null) => ({
    id: "tbx_00000000-0000-7000-8000-000000000001",
    spec,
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

import { Client } from "@xone/contracts/client";
import { Toolbox } from "@xone/contracts/toolbox";
import { expect, it } from "vitest";

import {
  canDecideChange,
  canEditChange,
  canRebaseChange,
  changeConflictFromFailure,
  classifyBump,
  decideChangeInput,
  openChangeInput,
  rebaseChangeInput,
  reviewStale,
  submitChangeInput,
  updateChangeInput,
} from "./change-requests";

const STAMP = "2026-01-01T00:00:00.000Z";

function spec(overrides: Record<string, unknown> = {}): Toolbox.Spec {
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
        credentials: [],
        allowHosts: ["orders.example"],
        limits: {
          timeoutMs: 5000,
          maxRequestBytes: 4096,
          maxResponseBytes: 2048,
          maxRedirects: 2,
          retries: 0,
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
                status: { type: "string", enum: ["open", "paid"] },
              },
            },
            fixed: { query: {} },
            response: { select: ["id", "status"], maxBytes: 1000 },
            risk: "read",
          },
        ],
      },
    ],
    ...overrides,
  });
}

function apiSpec(mutate: (operation: Toolbox.HttpOperation) => void) {
  const base = spec();
  const source = base.sources[0];
  if (!source || source.type !== "api") throw new Error("Expected API source");
  const operation = structuredClone(source.operations[0]!);
  mutate(operation);
  return Toolbox.Spec.parse({
    ...base,
    sources: [{ ...source, operations: [operation] }],
  });
}

it("classifies major, minor, patch and no-change bumps from the definition diff", () => {
  const base = spec();
  expect(classifyBump(base, spec())).toBe("none");
  expect(classifyBump(base, spec({ description: "Better copy." }))).toBe(
    "patch",
  );
  expect(
    classifyBump(
      base,
      apiSpec((operation) => {
        operation.description = "A friendlier description.";
      }),
    ),
  ).toBe("patch");
  expect(
    classifyBump(
      base,
      apiSpec((operation) => {
        operation.parameters = {
          ...operation.parameters,
          required: ["id"],
          properties: {
            ...(operation.parameters.properties as Record<string, unknown>),
            expand: { type: "string" },
          },
        };
      }),
    ),
  ).toBe("minor");
  expect(
    classifyBump(
      base,
      apiSpec((operation) => {
        operation.parameters = {
          ...operation.parameters,
          properties: {
            ...(operation.parameters.properties as Record<string, unknown>),
            expand: { type: "string" },
          },
        };
      }),
    ),
  ).toBe("minor");
  expect(
    classifyBump(
      base,
      apiSpec((operation) => {
        operation.parameters = {
          ...operation.parameters,
          required: ["id"],
          properties: {
            id: { type: "string" },
            status: { type: "string", enum: ["open", "paid", "refunded"] },
          },
        };
      }),
    ),
  ).toBe("minor");
  expect(
    classifyBump(
      base,
      apiSpec((operation) => {
        operation.parameters = {
          ...operation.parameters,
          required: ["id"],
          properties: {
            id: { type: "string" },
            status: { type: "string", enum: ["open"] },
          },
        };
      }),
    ),
  ).toBe("major");
  expect(
    classifyBump(
      base,
      apiSpec((operation) => {
        operation.response = {
          ...operation.response,
          select: ["id", "status", "total"],
        };
      }),
    ),
  ).toBe("minor");
  expect(
    classifyBump(
      base,
      apiSpec((operation) => {
        operation.response = { ...operation.response, select: ["id"] };
      }),
    ),
  ).toBe("major");
  expect(
    classifyBump(
      base,
      apiSpec((operation) => {
        operation.risk = "write";
      }),
    ),
  ).toBe("major");
  expect(
    classifyBump(
      base,
      apiSpec((operation) => {
        operation.path = "/v2/orders/{id}";
      }),
    ),
  ).toBe("major");
  const api = base.sources[0];
  if (!api || api.type !== "api") throw new Error("Expected API source");
  expect(
    classifyBump(
      base,
      Toolbox.Spec.parse({
        ...base,
        sources: [
          { ...api, operations: [...api.operations, operationClone("list")] },
        ],
      }),
    ),
  ).toBe("minor");
  expect(
    classifyBump(
      base,
      Toolbox.Spec.parse({
        ...base,
        sources: [{ ...api, operations: [] }],
      }),
    ),
  ).toBe("major");
  expect(
    classifyBump(
      base,
      Toolbox.Spec.parse({
        ...base,
        sources: [{ ...api, baseUrl: "https://other.example/api" }],
      }),
    ),
  ).toBe("major");
});

function operationClone(name: string): Toolbox.HttpOperation {
  return Toolbox.HttpOperation.parse({
    name,
    description: "List orders.",
    method: "GET",
    path: "/orders",
    risk: "read",
  });
}

it("validates change request action inputs with the contracts schemas", () => {
  expect(openChangeInput(2, " Title ", " Body ")).toEqual({
    input: { baseVersion: 2, title: "Title", description: "Body" },
  });
  expect(openChangeInput(0, "", "")).toMatchObject({
    issues: { baseVersion: expect.any(String) },
  });
  const unchanged = updateChangeInput(spec(), 3, "Title", "Read orders.");
  expect(unchanged).toMatchObject({
    input: { expectedRevision: 3, title: "Title", prefix: "orders" },
  });
  expect("input" in unchanged && unchanged.input.description).toBeUndefined();
  expect(
    updateChangeInput(spec({ description: "Edited." }), 3, "", "Read orders."),
  ).toMatchObject({ input: { description: "Edited." } });
  expect(updateChangeInput("nope", 3, "", "Read orders.")).toMatchObject({
    issues: expect.any(Object),
  });
  expect(submitChangeInput(" please ", 2)).toEqual({
    input: { note: "please", expectedRevision: 2 },
  });
  expect(decideChangeInput("", 2)).toEqual({
    input: { expectedRevision: 2 },
  });
  expect(rebaseChangeInput(2)).toEqual({ input: { expectedRevision: 2 } });
  expect(rebaseChangeInput(0)).toMatchObject({
    issues: { expectedRevision: expect.any(String) },
  });
});

it("checks review staleness and permissions", () => {
  const author = {
    id: "usr_01900000-0000-7000-8000-000000000002",
    role: "contributor" as const,
  };
  const maintainer = {
    id: "usr_01900000-0000-7000-8000-000000000003",
    role: "contributor" as const,
  };
  const admin = {
    id: "usr_01900000-0000-7000-8000-000000000001",
    role: "admin" as const,
  };
  const change = Toolbox.ChangeRequest.parse({
    id: "crq_01900000-0000-7000-8000-000000000001",
    toolboxID: "tbx_01900000-0000-7000-8000-000000000001",
    baseVersion: 2,
    revision: 3,
    state: "submitted",
    title: "",
    description: "",
    spec: spec(),
    hash: "a".repeat(64),
    authorID: author.id,
    authorName: "Alice",
    review: {
      id: "tbr_01900000-0000-7000-8000-000000000001",
      toolboxID: "tbx_01900000-0000-7000-8000-000000000001",
      version: 2,
      hash: "a".repeat(64),
      submitterID: author.id,
      submitterName: "Alice",
      state: "pending",
      note: null,
      decisionNote: null,
      reviewerID: null,
      reviewerName: null,
      publishedVersion: null,
      changeID: "crq_01900000-0000-7000-8000-000000000001",
      revision: 2,
      createdAt: STAMP,
      decidedAt: null,
    },
    createdAt: STAMP,
    updatedAt: STAMP,
  });
  expect(reviewStale(change)).toBe(true);
  expect(
    reviewStale({ ...change, review: { ...change.review!, revision: 3 } }),
  ).toBe(false);
  expect(canDecideChange(author, change, [author.id, maintainer.id])).toBe(
    false,
  );
  expect(canDecideChange(maintainer, change, [author.id, maintainer.id])).toBe(
    true,
  );
  expect(
    canDecideChange(
      { id: "usr_01900000-0000-7000-8000-000000000009", role: "contributor" },
      change,
      [author.id, maintainer.id],
    ),
  ).toBe(false);
  expect(canDecideChange(admin, change, [author.id])).toBe(true);
  expect(canEditChange(author, change)).toBe(true);
  expect(canEditChange(maintainer, change)).toBe(false);
  expect(canEditChange(author, { ...change, state: "approved" })).toBe(false);
  expect(canRebaseChange(author, change, [author.id])).toBe(true);
  expect(canRebaseChange(maintainer, change, [maintainer.id])).toBe(true);
  expect(
    canRebaseChange(
      { id: "usr_01900000-0000-7000-8000-000000000009", role: "contributor" },
      change,
      [author.id],
    ),
  ).toBe(false);
});

it("reads the latest change request from a 409 conflict", () => {
  const current = Toolbox.ChangeRequest.parse({
    id: "crq_01900000-0000-7000-8000-000000000001",
    toolboxID: "tbx_01900000-0000-7000-8000-000000000001",
    baseVersion: 2,
    revision: 4,
    state: "open",
    title: "",
    description: "",
    spec: spec(),
    hash: "a".repeat(64),
    authorID: "usr_01900000-0000-7000-8000-000000000002",
    authorName: "Alice",
    review: null,
    createdAt: STAMP,
    updatedAt: STAMP,
  });
  const failure = new Client.Error(
    409,
    "Conflict",
    [{ path: ["expectedRevision"], message: "At revision 4" }],
    current,
  );
  expect(changeConflictFromFailure(failure)).toMatchObject({
    issues: { expectedRevision: "At revision 4" },
    current: { revision: 4 },
  });
  expect(changeConflictFromFailure(new Error("nope"))).toBeUndefined();
});

import { Toolbox } from "@xone/contracts/toolbox";
import { expect, it } from "vitest";

import {
  emptyDraft,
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
        },
      ],
    },
  ],
});

it("saves an untouched stored toolbox unchanged", () => {
  expect(toInput(toDraft(spec))).toEqual({ input: spec });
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
  expect(testFingerprint(changedRisk, "get_order", '{"id":"1"}')).not.toBe(base);
});

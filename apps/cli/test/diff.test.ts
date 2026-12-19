import { expect, test } from "bun:test"

import { ToolboxManifest } from "@xone/contracts/toolbox-manifest"

import { Diff } from "../src/diff"

function manifest(overrides: object = {}) {
  return ToolboxManifest.Info.parse({
    apiVersion: "xone.dev/toolbox/v1",
    name: "orders",
    prefix: "orders",
    description: "Read orders.",
    sources: [
      {
        type: "api",
        id: "orders-api",
        name: "Orders API",
        baseUrl: "https://api.orders.example.com",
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
              properties: { id: { type: "string" } },
            },
            risk: "read",
          },
        ],
      },
    ],
    ...overrides,
  })
}

test("diff ignores version and object key order", () => {
  const published = manifest({ version: "2" })
  const local = ToolboxManifest.Info.parse({
    category: published.category,
    description: published.description,
    title: published.title,
    prefix: published.prefix,
    name: published.name,
    apiVersion: published.apiVersion,
    tests: [],
    auth: [],
    sources: published.sources,
    version: "9",
  })
  expect(Diff.compare(published, local)).toEqual([])
})

test("diff reports nested additions, removals and changes", () => {
  const published = manifest()
  const local = ToolboxManifest.Info.parse({
    ...published,
    description: "Read orders and customers.",
    sources: [
      {
        ...published.sources[0]!,
        operations: [
          { ...(published.sources[0] as { operations: object[] }).operations[0], risk: "write", method: "POST" },
          {
            name: "list_orders",
            description: "List orders.",
            method: "GET",
            path: "/orders",
            parameters: { type: "object", additionalProperties: false, properties: {} },
            risk: "read",
          },
        ],
      },
    ],
  })
  const differences = Diff.compare(published, local)
  expect(differences).toHaveLength(4)
  expect(differences[0]).toEqual({
    kind: "changed",
    path: ["description"],
    before: "Read orders.",
    after: "Read orders and customers.",
  })
  expect(differences[1]).toEqual({
    kind: "changed",
    path: ["sources", 0, "operations", 0, "method"],
    before: "GET",
    after: "POST",
  })
  expect(differences[2]).toEqual({
    kind: "changed",
    path: ["sources", 0, "operations", 0, "risk"],
    before: "read",
    after: "write",
  })
  expect(differences[3]).toMatchObject({
    kind: "added",
    path: ["sources", 0, "operations", 1],
    after: { name: "list_orders", risk: "read" },
  })
  expect(Diff.format(differences[0]!)).toBe('~ description: "Read orders." -> "Read orders and customers."')
  expect(Diff.format(differences[2]!)).toBe('~ sources[0].operations[0].risk: "read" -> "write"')
})

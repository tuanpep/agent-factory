import { describe, expect, test } from "bun:test"

import { Api } from "../src/api"
import { Registry } from "../src/registry"

describe("Registry.Input", () => {
  test("fills defaults per kind", () => {
    expect(Registry.Input.parse({ kind: "policy", name: "baseline", spec: { rules: { "*": "ask" } } })).toEqual({
      kind: "policy",
      name: "baseline",
      category: "common",
      description: "",
      spec: { rules: { "*": "ask" }, noRemember: [] },
    })
    const mcp = Registry.Input.parse({
      kind: "mcp",
      name: "flights",
      category: "travel",
      spec: { prefix: "flights", transport: { type: "stdio", command: "bun" } },
    })
    expect(mcp.kind === "mcp" && mcp.spec.transport).toEqual({ type: "stdio", command: "bun", args: [], env: {} })
  })

  test("checks the spec against the kind", () => {
    expect(Registry.Input.safeParse({ kind: "skill", name: "s", spec: { rules: {} } }).success).toBe(false)
    expect(Registry.Input.safeParse({ kind: "prompt", name: "p", spec: { body: "" } }).success).toBe(false)
    expect(Registry.Input.safeParse({ kind: "agent", name: "a", spec: {} }).success).toBe(false)
  })

  test("rejects an MCP prefix that would not split back from a tool name", () => {
    const input = (prefix: string) => ({
      kind: "mcp",
      name: "flights",
      spec: { prefix, transport: { type: "http", url: "https://flights.example/mcp" } },
    })
    expect(Registry.Input.safeParse(input("flights")).success).toBe(true)
    expect(Registry.Input.safeParse(input("my_flights")).success).toBe(false)
    expect(Registry.Input.safeParse(input("Flights")).success).toBe(false)
  })

  test("rejects names with spaces and categories that are not slugs", () => {
    const skill = { kind: "skill", spec: { body: "x" } }
    expect(Registry.Input.safeParse({ ...skill, name: "travel policy" }).success).toBe(false)
    expect(Registry.Input.safeParse({ ...skill, name: "t", category: "Travel" }).success).toBe(false)
  })
})

describe("Registry.Item", () => {
  const stamps = { createdAt: "2026-12-14T00:00:00.000Z", updatedAt: "2026-12-14T00:00:00.000Z" }

  test("requires an ID with the prefix of its kind", () => {
    const skill = { kind: "skill", name: "travel-policy", spec: { body: "x" }, ...stamps }
    expect(Registry.Item.safeParse({ ...skill, id: "skl_1" }).success).toBe(true)
    expect(Registry.Item.safeParse({ ...skill, id: "pol_1" }).success).toBe(false)
  })
})

test("registry routes live under /api and fill the item ID", () => {
  expect(Api.path(Api.routes.registry.usage.path, { itemID: "pol_1" })).toBe("/api/registry/pol_1/usage")
  expect(Api.routes.registry.categories.path).not.toStartWith("/api/registry/")
})

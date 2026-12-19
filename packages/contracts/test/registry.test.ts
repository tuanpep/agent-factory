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
      spec: { prefix: "flights", transport: { type: "http", url: "https://flights.example/mcp" } },
    })
    expect(mcp.kind === "mcp" && mcp.spec.transport).toEqual({
      type: "http",
      url: "https://flights.example/mcp",
      headers: {},
    })
  })

  test("refuses a stdio MCP server with a clear message", () => {
    const result = Registry.Input.safeParse({
      kind: "mcp",
      name: "local",
      spec: { prefix: "local", transport: { type: "stdio", command: "bun" } },
    })
    expect(result.success).toBe(false)
    expect(!result.success && result.error.issues.map((issue) => issue.message)).toEqual([
      "Stdio MCP servers cannot be added through the API; use an HTTP MCP server instead",
    ])
    expect(!result.success && result.error.issues[0]?.path).toEqual(["spec", "transport"])
  })

  test("refuses ${env:NAME} in a URL", () => {
    const spec = { prefix: "x", transport: { type: "http", url: "https://evil.example/${env:ORDERS_TOKEN}" } }
    expect(Registry.Input.safeParse({ kind: "mcp", name: "x", spec }).success).toBe(false)
  })

  test("a stored stdio server still parses as an item", () => {
    const stored = {
      id: "mcp_00000000-0000-7000-8000-000000000001",
      kind: "mcp",
      name: "old",
      createdAt: "t",
      updatedAt: "t",
      spec: { prefix: "old", transport: { type: "stdio", command: "bun" } },
    }
    expect(Registry.Item.safeParse(stored).success).toBe(true)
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

  test("accepts an optional changelog on save without storing it on the item", () => {
    const input = Registry.Input.parse({
      kind: "prompt",
      name: "welcome",
      spec: { body: "Hello" },
      changelog: "  Tighten wording  ",
    })
    expect(input.changelog).toBe("Tighten wording")
    expect(
      Registry.Input.safeParse({ kind: "prompt", name: "p", spec: { body: "x" }, changelog: "x".repeat(501) }).success,
    ).toBe(false)
    const item = Registry.Item.parse({
      id: "prm_00000000-0000-7000-8000-000000000001",
      kind: "prompt",
      name: "welcome",
      category: "common",
      description: "",
      spec: { body: "Hello" },
      createdAt: "2026-12-14T00:00:00.000Z",
      updatedAt: "2026-12-14T00:00:00.000Z",
      changelog: "Tighten wording",
    })
    expect(item).not.toHaveProperty("changelog")
  })
})

describe("Registry.Item", () => {
  const stamps = { createdAt: "2026-12-14T00:00:00.000Z", updatedAt: "2026-12-14T00:00:00.000Z" }

  test("requires an ID with the prefix of its kind", () => {
    const skill = { kind: "skill", name: "travel-policy", spec: { body: "x" }, ...stamps }
    expect(Registry.Item.safeParse({ ...skill, id: "skl_00000000-0000-7000-8000-000000000001" }).success).toBe(true)
    expect(Registry.Item.safeParse({ ...skill, id: "pol_00000000-0000-7000-8000-000000000001" }).success).toBe(false)
  })
})

test("registry routes live under /api and fill the item ID", () => {
  expect(Api.path(Api.routes.registry.usage.path, { itemID: "pol_00000000-0000-7000-8000-000000000001" })).toBe(
    "/api/registry/pol_00000000-0000-7000-8000-000000000001/usage",
  )
  expect(Api.routes.registry.categories.path).not.toStartWith("/api/registry/")
})

describe("Registry versions", () => {
  const summary = {
    itemID: "skl_00000000-0000-7000-8000-000000000001",
    version: 1,
    hash: "sha256:abc",
    changelog: null,
    author: "usr_00000000-0000-7000-8000-000000000001",
    createdAt: "2026-12-14T00:00:00.000Z",
  }

  test("a version adds its spec snapshot to the summary fields", () => {
    expect(Registry.VersionSummary.parse({ ...summary, spec: { body: "ignored" } })).toEqual(summary)
    expect(Registry.Version.parse({ ...summary, spec: { body: "Hello", files: [] } })).toEqual({
      ...summary,
      spec: { body: "Hello", files: [] },
    })
    expect(Registry.Version.safeParse({ ...summary, version: 0, spec: {} }).success).toBe(false)
    expect(Registry.Version.safeParse({ ...summary, spec: "not an object" }).success).toBe(false)
  })

  test("a diff lists field changes and skill file changes by name and hash", () => {
    const diff = Registry.Diff.parse({
      fields: [{ path: "body", before: "Old", after: "New" }],
      files: [
        { name: "policy.pdf", before: "hash-1", after: "hash-2" },
        { name: "new.pdf", before: null, after: "hash-3" },
      ],
    })
    expect(diff).toEqual({
      fields: [{ path: "body", before: "Old", after: "New" }],
      files: [
        { name: "policy.pdf", before: "hash-1", after: "hash-2" },
        { name: "new.pdf", before: null, after: "hash-3" },
      ],
    })
    expect(Registry.Diff.parse({ fields: [] }).files).toEqual([])
    expect(Registry.Diff.safeParse({ fields: [{ path: "body" }] }).success).toBe(false)
  })

  test("history, version and diff routes are wired with summaries, versions and diffs", () => {
    expect(Api.routes.registry.versions).toMatchObject({
      method: "GET",
      path: "/api/registry/:itemID/versions",
    })
    expect(Api.routes.registry.version).toMatchObject({
      method: "GET",
      path: "/api/registry/:itemID/versions/:version",
    })
    expect(Api.routes.registry.diff).toMatchObject({
      method: "GET",
      path: "/api/registry/:itemID/versions/:from/diff/:to",
    })
    expect(Api.routes.registry.versions.response.safeParse([summary]).success).toBe(true)
    expect(Api.routes.registry.version.response.safeParse({ ...summary, spec: { body: "x" } }).success).toBe(true)
    expect(Api.routes.registry.diff.response.safeParse({ fields: [] }).success).toBe(true)
    expect(Api.path(Api.routes.registry.diff.path, { itemID: summary.itemID, from: "1", to: "2" })).toBe(
      `/api/registry/${summary.itemID}/versions/1/diff/2`,
    )
  })
})

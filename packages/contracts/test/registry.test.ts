import { describe, expect, test } from "bun:test"

import { Api } from "../src/api"
import { Audit } from "../src/audit"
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

  test("labels follow category names, reserve latest and sit on non-MCP item details", () => {
    for (const valid of ["production", "staging", "team-finance", "canary2"]) {
      expect(Registry.Label.safeParse(valid).success).toBe(true)
    }
    for (const invalid of ["latest", "Production", "team_finance", "", "-draft", "a".repeat(41)]) {
      expect(Registry.Label.safeParse(invalid).success).toBe(false)
    }
    expect(Registry.Labels.parse({ latest: 3, production: 2 })).toEqual({ latest: 3, production: 2 })
    expect(Registry.Labels.safeParse({ production: 0 }).success).toBe(false)
    expect(Registry.Labels.safeParse({ Bad: 1 }).success).toBe(false)

    const prompt = Registry.Item.parse({
      id: "prm_00000000-0000-7000-8000-000000000001",
      kind: "prompt",
      name: "welcome",
      spec: { body: "Hello" },
      ...stamps,
    })
    expect(prompt.kind === "prompt" && prompt.labels).toEqual({})
    const labelled = Registry.Item.parse({
      id: "skl_00000000-0000-7000-8000-000000000001",
      kind: "skill",
      name: "travel-policy",
      spec: { body: "x" },
      labels: { latest: 4, production: 3 },
      ...stamps,
    })
    expect(labelled.kind === "skill" && labelled.labels).toEqual({ latest: 4, production: 3 })
    const mcp = Registry.Item.parse({
      id: "mcp_00000000-0000-7000-8000-000000000001",
      kind: "mcp",
      name: "flights",
      spec: { prefix: "flights", transport: { type: "http", url: "https://flights.example/mcp" } },
      ...stamps,
    })
    expect(mcp).not.toHaveProperty("labels")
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
    expect(Registry.Version.parse({ ...summary, deprecated: true, spec: {} }).deprecated).toBe(true)
    expect(Registry.Version.parse({ ...summary, spec: {} })).not.toHaveProperty("deprecated")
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

describe("Registry release inputs, usage and audit", () => {
  const itemID = "prm_00000000-0000-7000-8000-000000000001"
  const agentID = "agt_00000000-0000-7000-8000-000000000001"

  test("promote, publish and deprecate inputs validate their fields", () => {
    expect(Registry.PromoteInput.parse({ version: 3, expectedVersion: 2, reason: "  Stable  " })).toEqual({
      version: 3,
      expectedVersion: 2,
      reason: "Stable",
    })
    expect(Registry.PromoteInput.parse({ version: 3 })).toEqual({ version: 3 })
    expect(Registry.PromoteInput.safeParse({ version: 0 }).success).toBe(false)
    expect(Registry.PromoteInput.safeParse({ version: 3, expectedVersion: -1 }).success).toBe(false)
    expect(Registry.PublishInput.parse({ changelog: "  Fix typo  ", expectedDraftRevision: 4 })).toEqual({
      changelog: "Fix typo",
      expectedDraftRevision: 4,
    })
    expect(Registry.DeprecateInput.parse({ reason: "Replaced by v4" })).toEqual({ reason: "Replaced by v4" })
    expect(Registry.DeprecateInput.parse({})).toEqual({})
  })

  test("usage entries carry the ref form, resolved version and how many versions behind", () => {
    const usage = Registry.Usage.parse({
      agents: [
        { id: agentID, name: "booker", ref: { label: "production" }, resolvedVersion: 3, versionsBehind: 1 },
        { id: agentID, name: "helper", ref: { version: 2 }, resolvedVersion: 2, versionsBehind: 2 },
        { id: agentID, name: "pending", ref: { label: "staging" }, resolvedVersion: null, versionsBehind: 0 },
      ],
      ceiling: true,
    })
    expect(usage.agents[0]).toEqual({
      id: agentID,
      name: "booker",
      ref: { label: "production" },
      resolvedVersion: 3,
      versionsBehind: 1,
    })
    expect(Registry.Usage.safeParse({ agents: [{ id: agentID, name: "a", ref: {} }], ceiling: false }).success).toBe(
      false,
    )
    expect(
      Registry.Usage.safeParse({
        agents: [{ id: agentID, name: "a", ref: { label: "latest" }, resolvedVersion: 1, versionsBehind: 0 }],
        ceiling: false,
      }).success,
    ).toBe(false)
    expect(
      Registry.Usage.safeParse({
        agents: [{ id: agentID, name: "a", ref: { version: 1 }, resolvedVersion: 1, versionsBehind: -1 }],
        ceiling: false,
      }).success,
    ).toBe(false)
  })

  test("release audit records parse their actions and fields", () => {
    const release = Audit.RegistryRelease.parse({
      time: "2026-12-20T00:00:00.000Z",
      actor: "usr_00000000-0000-7000-8000-000000000001",
      itemID,
      action: "rolled_back",
      label: "production",
      from: 3,
      to: 2,
      reason: "Bad rollout",
    })
    expect(release).toMatchObject({ action: "rolled_back", label: "production", from: 3, to: 2 })
    for (const action of ["published", "promoted", "rolled_back", "deprecated"]) {
      expect(Audit.RegistryRelease.safeParse({ ...release, action }).success).toBe(true)
    }
    expect(Audit.RegistryRelease.safeParse({ ...release, action: "deleted" }).success).toBe(false)
    expect(Audit.RegistryRelease.safeParse({ ...release, to: 0 }).success).toBe(false)
    expect(Audit.RegistryRelease.safeParse({ ...release, label: "latest" }).success).toBe(false)
    expect(Audit.RegistryRelease.parse({ time: "t", actor: "system", itemID, action: "published", to: 1 })).toEqual({
      time: "t",
      actor: "system",
      itemID,
      action: "published",
      to: 1,
    })
  })

  test("publish, promote, deprecate and release routes are wired", () => {
    expect(Api.routes.registry.publish).toMatchObject({
      method: "POST",
      path: "/api/registry/:itemID/versions",
    })
    expect(Api.routes.registry.promote).toMatchObject({
      method: "PUT",
      path: "/api/registry/:itemID/labels/:label",
    })
    expect(Api.routes.registry.deprecate).toMatchObject({
      method: "POST",
      path: "/api/registry/:itemID/versions/:version/deprecate",
    })
    expect(Api.routes.registry.releases).toMatchObject({
      method: "GET",
      path: "/api/registry/:itemID/releases",
    })
    expect(Api.path(Api.routes.registry.promote.path, { itemID, label: "production" })).toBe(
      `/api/registry/${itemID}/labels/production`,
    )
    expect(Api.path(Api.routes.registry.deprecate.path, { itemID, version: "2" })).toBe(
      `/api/registry/${itemID}/versions/2/deprecate`,
    )
    expect(Api.routes.registry.publish.body.safeParse({ changelog: "Initial" }).success).toBe(true)
    expect(Api.routes.registry.promote.body.safeParse({ version: 2 }).success).toBe(true)
    expect(Api.routes.registry.deprecate.body.safeParse({ reason: "Old" }).success).toBe(true)
    expect(
      Api.routes.registry.releases.response.safeParse([
        { time: "t", actor: "system", itemID, action: "published", to: 1 },
      ]).success,
    ).toBe(true)
  })
})

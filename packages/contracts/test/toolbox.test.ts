import { describe, expect, test } from "bun:test"

import { AgentSpec } from "../src/agent-spec"
import { Api } from "../src/api"
import { Catalog } from "../src/catalog"
import { Id } from "../src/id"
import { Toolbox } from "../src/toolbox"

describe("Toolbox contracts", () => {
  test("new ID kinds are prefixed UUIDv7 and accepted by their schemas", () => {
    expect(Id.Toolbox.safeParse(Id.create("toolbox")).success).toBe(true)
    expect(Id.ToolboxTest.safeParse(Id.create("toolboxTest")).success).toBe(true)
    expect(Id.Toolbox.safeParse(Id.create("policy")).success).toBe(false)
  })

  test("fills API source, operation, credential and limit defaults", () => {
    const spec = Toolbox.Spec.parse({
      name: "orders",
      prefix: "orders",
      sources: [
        {
          type: "api",
          baseUrl: "https://orders.example/api",
          operations: [
            {
              name: "get_order",
              description: "Look up one order.",
              method: "GET",
              path: "/orders/{id}",
              risk: "read",
            },
          ],
        },
      ],
    })
    expect(spec).toMatchObject({
      description: "",
      category: "common",
      enabled: true,
    })
    const source = spec.sources[0]!
    if (source.type !== "api") throw new Error("Expected an API source")
    expect(source).toMatchObject({
      type: "api",
      id: "api",
      name: "API",
      credentials: [],
      allowHosts: [],
      limits: {
        timeoutMs: 10_000,
        maxRequestBytes: 65_536,
        maxResponseBytes: 20_000,
        maxRedirects: 5,
        retries: 0,
        rateLimitPerMinute: 60,
      },
    })
    expect(source.operations[0]).toMatchObject({
      parameters: { type: "object", additionalProperties: false, properties: {}, required: [] },
      fixed: { query: {} },
      response: {},
    })
  })

  test("fills native source defaults and accepts only known core tools", () => {
    const spec = Toolbox.Spec.parse({
      name: "core",
      prefix: "core",
      sources: [{ type: "native" }],
    })
    expect(spec.sources[0]).toEqual({
      type: "native",
      id: "core",
      name: "Core tools",
      tools: [],
      allowHosts: [],
    })
    const selected = Toolbox.Spec.parse({
      name: "core",
      prefix: "core",
      sources: [{ type: "native", tools: ["read_file", "http_fetch"], allowHosts: ["api.example.com"] }],
    })
    expect(selected.sources[0]).toMatchObject({
      type: "native",
      tools: ["read_file", "http_fetch"],
      allowHosts: ["api.example.com"],
    })
    expect(Toolbox.ToolboxSourceRef.safeParse({ type: "native", tools: ["not_a_tool"] }).success).toBe(false)
    expect(Toolbox.NativeSource.safeParse({ type: "native", code: "return 1" }).success).toBe(false)
  })

  test("maps stored legacy notes tools to the scoped memory tools", () => {
    const spec = Toolbox.Spec.parse({
      name: "core",
      prefix: "core",
      sources: [{ type: "native", tools: ["save_note", "read_notes"] }],
    })
    expect(spec.sources[0]).toMatchObject({
      type: "native",
      tools: ["memory_save", "memory_search"],
    })
  })

  test("rejects bad secret references, header names, risk and prefixes", () => {
    const source = {
      type: "api",
      baseUrl: "https://orders.example",
      credentials: [{ secret: "lower", header: "Bad Header", prefix: "", host: "orders.example", scheme: "https" }],
    }
    expect(Toolbox.ApiSource.safeParse(source).success).toBe(false)
    expect(Toolbox.Spec.safeParse({ name: "x", prefix: "Bad Prefix", sources: [] }).success).toBe(false)
    expect(Toolbox.Risk.safeParse("admin").success).toBe(false)
  })

  test("an agent can select a published toolbox version and some operations", () => {
    const spec = AgentSpec.Info.parse({
      id: "agt_00000000-0000-7000-8000-000000000001",
      name: "reader",
      tools: [
        {
          toolbox: "tbx_00000000-0000-7000-8000-000000000001",
          version: 2,
          tools: ["get_order"],
        },
      ],
    })
    expect(spec.tools).toEqual([
      { toolbox: "tbx_00000000-0000-7000-8000-000000000001", version: 2, tools: ["get_order"] },
    ])
    expect(
      AgentSpec.Info.safeParse({
        id: "agt_00000000-0000-7000-8000-000000000001",
        name: "reader",
        tools: [{ toolbox: "orders", version: 1 }],
      }).success,
    ).toBe(false)
    expect(
      AgentSpec.ToolboxRef.parse({
        toolbox: "tbx_00000000-0000-7000-8000-000000000001",
        version: 2,
        discover: true,
      }),
    ).toMatchObject({ discover: true })
  })

  test("rejects custom-code and other non-API toolbox sources", () => {
    for (const type of ["code", "custom-code", "sandbox", "script"]) {
      expect(
        Toolbox.Spec.safeParse({
          name: "orders",
          prefix: "orders",
          sources: [{ type, code: "return 'hello'", runtime: "node", baseUrl: "https://orders.example" }],
        }).success,
      ).toBe(false)
    }
    for (const field of ["code", "script", "command", "image", "runtime", "entrypoint"]) {
      expect(
        Toolbox.ApiSource.safeParse({
          type: "api",
          baseUrl: "https://orders.example",
          [field]: "x",
        }).success,
      ).toBe(false)
    }
    expect(
      Toolbox.Spec.safeParse({
        name: "orders",
        prefix: "orders",
        sources: [{ type: "api", baseUrl: "https://orders.example", code: "return 'hello'" }],
      }).success,
    ).toBe(false)
  })

  test("operations accept optional v2 fields and keep existing operations backward compatible", () => {
    const operation = Toolbox.HttpOperation.parse({
      name: "get_order",
      title: "Get order",
      description: "Look up one order by its ID.",
      method: "GET",
      path: "/orders/{order_id}",
      parameters: {
        type: "object",
        properties: {
          order_id: { type: "string" },
          expand: { type: "array", items: { type: "string", enum: ["items", "customer"] } },
          x_request_id: { type: "string" },
          customer_name: { type: "string" },
        },
        required: ["order_id"],
      },
      bind: {
        order_id: "path",
        expand: { in: "query", style: "form", explode: false },
        x_request_id: { in: "header" },
        customer_name: { in: "body", pointer: "/customer/name" },
      },
      output: {
        schema: { type: "object", properties: { id: { type: "string" } } },
        select: ["id", "status", "items[*].sku"],
      },
      risk: "read",
      idempotent: true,
      examples: [{ arguments: { order_id: "ord_123" } }],
      deprecated: false,
    })
    expect(operation).toMatchObject({
      title: "Get order",
      bind: {
        order_id: "path",
        expand: { in: "query", style: "form", explode: false },
        x_request_id: { in: "header" },
        customer_name: { in: "body", pointer: "/customer/name" },
      },
      output: {
        schema: { type: "object", properties: { id: { type: "string" } } },
        select: ["id", "status", "items[*].sku"],
      },
      idempotent: true,
      examples: [{ arguments: { order_id: "ord_123" } }],
      deprecated: false,
    })

    const form = Toolbox.HttpOperation.parse({
      name: "create_order",
      description: "Create one order.",
      method: "POST",
      path: "/orders",
      risk: "write",
      bind: {
        note: { in: "form", style: "form", explode: true },
        payload: { in: "body" },
      },
    })
    expect(form.bind?.note).toEqual({ in: "form", style: "form", explode: true })
    expect(form.bind?.payload).toEqual({ in: "body" })

    const legacy = Toolbox.HttpOperation.parse({
      name: "get_order",
      description: "Look up one order.",
      method: "GET",
      path: "/orders/{order_id}",
      risk: "read",
    })
    expect(legacy.title).toBeUndefined()
    expect(legacy.bind).toBeUndefined()
    expect(legacy.output).toBeUndefined()
    expect(legacy.examples).toBeUndefined()
    expect(legacy.idempotent).toBeUndefined()
    expect(legacy.deprecated).toBeUndefined()

    const base = {
      name: "get_order",
      description: "Look up one order.",
      method: "GET",
      path: "/orders",
      risk: "read",
    }
    expect(Toolbox.HttpOperation.safeParse({ ...base, bind: { order_id: "url" } }).success).toBe(false)
    expect(
      Toolbox.HttpOperation.safeParse({ ...base, bind: { order_id: { in: "query", style: "bogus" } } }).success,
    ).toBe(false)
    expect(
      Toolbox.HttpOperation.safeParse({ ...base, bind: { order_id: { in: "body", pointer: "a/b" } } }).success,
    ).toBe(false)
    expect(Toolbox.HttpOperation.safeParse({ ...base, output: { select: [""] } }).success).toBe(false)
    expect(Toolbox.HttpOperation.safeParse({ ...base, title: "" }).success).toBe(false)
    expect(Toolbox.HttpOperation.safeParse({ ...base, idempotent: "yes" }).success).toBe(false)
    expect(Toolbox.HttpOperation.safeParse({ ...base, deprecated: "no" }).success).toBe(false)
    expect(Toolbox.HttpOperation.safeParse({ ...base, examples: [{ arguments: "nope" }] }).success).toBe(false)
  })

  test("operations accept an optional valid category and reject invalid categories", () => {
    expect(
      Toolbox.HttpOperation.parse({
        name: "get_order",
        description: "Look up one order.",
        method: "GET",
        path: "/orders",
        risk: "read",
        category: "orders-read",
      }).category,
    ).toBe("orders-read")
    expect(
      Toolbox.HttpOperation.safeParse({
        name: "get_order",
        description: "Look up one order.",
        method: "GET",
        path: "/orders",
        risk: "read",
        category: "Orders Read",
      }).success,
    ).toBe(false)
    expect(
      Toolbox.HttpOperation.parse({
        name: "get_order",
        description: "Look up one order.",
        method: "GET",
        path: "/orders",
        risk: "read",
      }).category,
    ).toBeUndefined()
    expect(Toolbox.Spec.safeParse({ name: "orders", prefix: "orders", category: "Bad Cat" }).success).toBe(false)
  })

  test("catalog tool carries definition, source, version, risk, pin, review and matching permission patterns", () => {
    const tool = Catalog.Tool.parse({
      name: "orders_get_order",
      description: "Look up one order.",
      parameters: { type: "object", additionalProperties: false, properties: {} },
      strict: true,
      source: {
        type: "toolbox",
        toolboxID: "tbx_00000000-0000-7000-8000-000000000001",
        toolboxVersion: 2,
        toolboxName: "orders",
        sourceID: "api",
      },
      version: 2,
      risk: "write",
      category: "travel",
      pin: {
        toolboxID: "tbx_00000000-0000-7000-8000-000000000001",
        toolboxVersion: 2,
        sourceID: "api",
        toolName: "orders_get_order",
        definitionHash: "a".repeat(64),
      },
      review: { state: "approved", baselineHash: "a".repeat(64), currentHash: "a".repeat(64), reviewedAt: null },
      permission: {
        default: "ask",
        patterns: [{ tool: "orders_get_order", pattern: "*", action: "ask" }],
      },
    })
    expect(tool.permission.default).toBe("ask")
    expect(tool.category).toBe("travel")
    expect(
      Catalog.Tool.safeParse({
        ...tool,
        source: { type: "pack", pack: "files" },
        version: null,
      }).success,
    ).toBe(false)
    expect(
      Catalog.Tool.parse({
        ...tool,
        source: {
          type: "mcp",
          mcpID: "mcp_00000000-0000-7000-8000-000000000001",
          mcpName: "echo",
          prefix: "echo",
          remoteName: "ping",
        },
        version: null,
        review: { state: "changed", baselineHash: "a".repeat(64), currentHash: "b".repeat(64), reviewedAt: null },
      }).review.state,
    ).toBe("changed")
  })

  test("toolbox updates, publishes and rollbacks accept optional expected versions and conflict state", () => {
    expect(Toolbox.UpdateInput.parse({ name: "orders", prefix: "orders", expectedDraftVersion: 3 })).toMatchObject({
      expectedDraftVersion: 3,
    })
    expect(Toolbox.PublishInput.parse({ expectedDraftVersion: 3, expectedPublishedVersion: null })).toEqual({
      expectedDraftVersion: 3,
      expectedPublishedVersion: null,
    })
    expect(Toolbox.RollbackInput.parse({ version: 2, expectedPublishedVersion: 4 })).toEqual({
      version: 2,
      expectedPublishedVersion: 4,
    })
    const detail = Toolbox.Detail.parse({
      id: "tbx_00000000-0000-7000-8000-000000000001",
      spec: {
        name: "orders",
        description: "",
        category: "common",
        prefix: "orders",
        enabled: true,
        sources: [],
      },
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
    })
    expect(
      Toolbox.Conflict.parse({
        fields: [{ path: ["expectedDraftVersion"], message: "Draft changed" }],
        current: detail,
      }).current.draftVersion,
    ).toBe(3)
  })

  test("semver is exact and version ranges accept exact semver, tilde, caret and channel names", () => {
    for (const valid of ["0.0.0", "1.4.2", "12.0.3"]) {
      expect(Toolbox.SemVer.safeParse(valid).success).toBe(true)
    }
    for (const invalid of ["1.4", "01.4.0", "^1.4", "~1.4", "stable", ">=1.0.0", "1.4.2-beta"]) {
      expect(Toolbox.SemVer.safeParse(invalid).success).toBe(false)
    }
    for (const valid of ["1.4.2", "0.1.0", "~1.4", "^1.4", "~0.0", "^10.20", "stable", "beta", "next-2"]) {
      expect(Toolbox.VersionRange.safeParse(valid).success).toBe(true)
    }
    for (const invalid of ["1.4", "~1.4.0", "^1.4.0", "~1", "^1", ">=1.4.0", "*", "", "Beta", "1.x"]) {
      expect(Toolbox.VersionRange.safeParse(invalid).success).toBe(false)
    }
  })

  test("stored version shapes carry exact semver, integer build and lifecycle timestamps", () => {
    const version = {
      id: "tbx_00000000-0000-7000-8000-000000000001",
      version: 2,
      semver: "1.1.0",
      build: 2,
      status: "published",
      hash: "a".repeat(64),
      note: null,
      revertedFrom: null,
      deprecatedAt: "2026-01-02T00:00:00.000Z",
      yankedAt: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      publishedAt: "2026-01-01T00:00:00.000Z",
    }
    expect(Toolbox.VersionSummary.parse(version)).toMatchObject({
      semver: "1.1.0",
      build: 2,
      deprecatedAt: "2026-01-02T00:00:00.000Z",
      yankedAt: null,
    })
    expect(Toolbox.VersionSummary.safeParse({ ...version, semver: "^1.1" }).success).toBe(false)
    const detail = {
      ...version,
      spec: { name: "orders", description: "", category: "common", prefix: "orders", enabled: true, sources: [] },
      tools: [],
      tests: [],
    }
    expect(Toolbox.VersionDetail.parse(detail)).toMatchObject({ semver: "1.1.0", build: 2, yankedAt: null })
    expect(Toolbox.VersionDetail.safeParse({ ...detail, semver: "~1.1" }).success).toBe(false)
    expect(
      Toolbox.Reference.parse({
        agentID: "agt_00000000-0000-7000-8000-000000000001",
        agentName: "reader",
        version: "^1.1",
      }).version,
    ).toBe("^1.1")

    const summary = Toolbox.Summary.parse({
      id: "tbx_00000000-0000-7000-8000-000000000001",
      name: "orders",
      description: "",
      category: "common",
      prefix: "orders",
      enabled: true,
      draftVersion: 3,
      publishedVersion: 2,
      semver: "1.1.0",
      build: 2,
      deprecatedAt: null,
      yankedAt: "2026-01-03T00:00:00.000Z",
      ownerID: null,
      ownerName: null,
      reviewState: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    })
    expect(summary).toMatchObject({
      semver: "1.1.0",
      build: 2,
      deprecatedAt: null,
      yankedAt: "2026-01-03T00:00:00.000Z",
    })
    expect(Toolbox.Summary.safeParse({ ...summary, semver: "^1.1" }).success).toBe(false)
    expect(
      Toolbox.Summary.parse({
        id: "tbx_00000000-0000-7000-8000-000000000001",
        name: "orders",
        description: "",
        category: "common",
        prefix: "orders",
        enabled: true,
        draftVersion: 1,
        publishedVersion: null,
        ownerID: null,
        ownerName: null,
        reviewState: null,
        updatedAt: "2026-01-01T00:00:00.000Z",
      }),
    ).toMatchObject({ semver: null, build: null, deprecatedAt: null, yankedAt: null })
  })

  test("bump and diff describe per-tool changes, reasons and computed bump", () => {
    for (const bump of ["major", "minor", "patch"]) {
      expect(Toolbox.Bump.safeParse(bump).success).toBe(true)
    }
    expect(Toolbox.Bump.safeParse("huge").success).toBe(false)
    const diff = Toolbox.Diff.parse({
      bump: "major",
      tools: [
        { toolName: "orders_get_order", change: "added", reasons: ["New tool"], bump: "minor" },
        { toolName: "orders_cancel", change: "removed", reasons: ["Tool removed"], bump: "major" },
        { toolName: "orders_list", change: "changed", reasons: ["Description changed"], bump: "patch" },
      ],
    })
    expect(diff.bump).toBe("major")
    expect(diff.tools.map((tool) => tool.change)).toEqual(["added", "removed", "changed"])
    expect(Toolbox.Diff.safeParse({ bump: "huge", tools: [] }).success).toBe(false)
    expect(
      Toolbox.Diff.safeParse({
        bump: "patch",
        tools: [{ toolName: "orders_list", change: "renamed", reasons: [], bump: "patch" }],
      }).success,
    ).toBe(false)
  })

  test("publish input accepts an optional bump and rejects unknown bumps", () => {
    expect(Toolbox.PublishInput.parse({ bump: "minor" })).toEqual({ bump: "minor" })
    expect(Toolbox.PublishInput.safeParse({ bump: "huge" }).success).toBe(false)
  })

  test("routes cover the phase 1 toolbox surface", () => {
    expect(Api.routes.toolbox.list).toMatchObject({ method: "GET", path: "/api/toolboxes" })
    expect(Api.routes.toolbox.create).toMatchObject({ method: "POST", path: "/api/toolboxes" })
    expect(Api.routes.toolbox.get).toMatchObject({ method: "GET", path: "/api/toolboxes/:toolboxID" })
    expect(Api.routes.toolbox.update).toMatchObject({ method: "PUT", path: "/api/toolboxes/:toolboxID" })
    expect(Api.routes.toolbox.remove).toMatchObject({ method: "DELETE", path: "/api/toolboxes/:toolboxID" })
    expect(Api.routes.toolbox.validate).toMatchObject({
      method: "POST",
      path: "/api/toolboxes/:toolboxID/validate",
    })
    expect(Api.routes.toolbox.test).toMatchObject({ method: "POST", path: "/api/toolboxes/:toolboxID/test" })
    expect(Api.routes.toolbox.publish).toMatchObject({
      method: "POST",
      path: "/api/toolboxes/:toolboxID/publish",
    })
    expect(Api.routes.toolbox.versions).toMatchObject({
      method: "GET",
      path: "/api/toolboxes/:toolboxID/versions",
    })
    expect(Api.routes.toolbox.version).toMatchObject({
      method: "GET",
      path: "/api/toolboxes/:toolboxID/versions/:version",
    })
    expect(Api.routes.toolbox.diff).toMatchObject({
      method: "GET",
      path: "/api/toolboxes/:toolboxID/versions/:from/diff/:to",
    })
    expect(Api.routes.toolbox.deprecate).toMatchObject({
      method: "POST",
      path: "/api/toolboxes/:toolboxID/versions/:version/deprecate",
    })
    expect(Api.routes.toolbox.yank).toMatchObject({
      method: "POST",
      path: "/api/toolboxes/:toolboxID/versions/:version/yank",
    })
    expect(Api.routes.toolbox.undeprecate).toMatchObject({
      method: "POST",
      path: "/api/toolboxes/:toolboxID/versions/:version/undeprecate",
    })
    expect(Api.routes.toolbox.rollback).toMatchObject({
      method: "POST",
      path: "/api/toolboxes/:toolboxID/rollback",
    })
    expect(Api.routes.toolbox.import).toMatchObject({
      method: "POST",
      path: "/api/toolboxes/:toolboxID/import",
    })
    expect(Api.routes.catalog.tools).toMatchObject({ method: "GET", path: "/api/catalog/tools" })
    expect(Api.routes.catalog.categories).toMatchObject({ method: "GET", path: "/api/catalog/categories" })
    expect(Api.routes.catalog).not.toHaveProperty("packs")
    expect(Catalog.Query.parse({ q: "  orders ", category: " travel " })).toEqual({
      q: "orders",
      category: "travel",
    })
    expect(Catalog.CategoryCount.parse({ name: "travel", count: 2 }).count).toBe(2)
    expect(Api.routes.registry.reviews).toMatchObject({
      method: "GET",
      path: "/api/registry/:itemID/reviews",
    })
    expect(Api.routes.registry.acceptReview).toMatchObject({
      method: "POST",
      path: "/api/registry/:itemID/reviews/:toolName/accept",
    })
  })
})

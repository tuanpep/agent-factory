import { describe, expect, test } from "bun:test"

import { AgentSpec } from "../src/agent-spec"
import { Api } from "../src/api"
import { Catalog } from "../src/catalog"
import { Id } from "../src/id"
import { Toolbox } from "../src/toolbox"
import { ToolboxReview } from "../src/toolbox-review"

describe("Toolbox contracts", () => {
  test("new ID kinds are prefixed UUIDv7 and accepted by their schemas", () => {
    expect(Id.Toolbox.safeParse(Id.create("toolbox")).success).toBe(true)
    expect(Id.ToolboxTest.safeParse(Id.create("toolboxTest")).success).toBe(true)
    expect(Id.Toolbox.safeParse(Id.create("policy")).success).toBe(false)
    expect(Id.prefixes.changeRequest).toBe("crq")
    expect(Id.ChangeRequest.safeParse(Id.create("changeRequest")).success).toBe(true)
    expect(Id.ChangeRequest.safeParse(Id.create("toolbox")).success).toBe(false)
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

  test("fills mcp source defaults and accepts an optional tool allowlist", () => {
    const spec = Toolbox.Spec.parse({
      name: "flights",
      prefix: "flights",
      sources: [{ type: "mcp", transport: { type: "http", url: "https://flights.example/mcp" } }],
    })
    expect(spec.sources[0]).toEqual({
      type: "mcp",
      id: "mcp",
      name: "MCP",
      transport: { type: "http", url: "https://flights.example/mcp", headers: {} },
    })
    const selected = Toolbox.Spec.parse({
      name: "flights",
      prefix: "flights",
      sources: [
        {
          type: "mcp",
          id: "flights-mcp",
          name: "Flights",
          transport: {
            type: "http",
            url: "https://flights.example/mcp",
            headers: { authorization: "Bearer ${env:FLIGHTS_TOKEN}" },
          },
          tools: ["search_flights"],
        },
      ],
    })
    expect(selected.sources[0]).toMatchObject({
      type: "mcp",
      id: "flights-mcp",
      name: "Flights",
      tools: ["search_flights"],
      transport: { headers: { authorization: "Bearer ${env:FLIGHTS_TOKEN}" } },
    })
    expect(Toolbox.McpSource.safeParse({ type: "mcp", transport: { type: "stdio", command: "bun" } }).success).toBe(
      false,
    )
    expect(
      Toolbox.McpSource.safeParse({
        type: "mcp",
        transport: { type: "http", url: "https://flights.example/${env:FLIGHTS_TOKEN}" },
      }).success,
    ).toBe(false)
    expect(
      Toolbox.McpSource.safeParse({
        type: "mcp",
        transport: { type: "http", url: "https://flights.example/mcp" },
        code: "return 1",
      }).success,
    ).toBe(false)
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

  test("catalog tool carries definition, source, version, risk, pin and matching permission patterns", () => {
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
      Catalog.Tool.safeParse({
        ...tool,
        source: {
          type: "mcp",
          mcpID: "mcp_00000000-0000-7000-8000-000000000001",
          mcpName: "echo",
          prefix: "echo",
          remoteName: "ping",
        },
        version: null,
      }).success,
    ).toBe(false)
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
    expect(Api.routes.toolbox.testSource).toMatchObject({
      method: "POST",
      path: "/api/toolboxes/:toolboxID/sources/test",
    })
    expect(Api.routes.toolbox.syncMcp).toMatchObject({
      method: "POST",
      path: "/api/toolboxes/:toolboxID/sync",
    })
    expect(Api.routes.toolbox.sync).toMatchObject({
      method: "POST",
      path: "/api/toolboxes/:toolboxID/sources/:sourceID/sync",
    })
    expect(Toolbox.SyncInput.parse({ expectedPublishedVersion: null })).toEqual({ expectedPublishedVersion: null })
    expect(Toolbox.SourceTestInput.parse({})).toEqual({})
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
    expect(Api.routes.registry).not.toHaveProperty("test")
    expect(Api.routes.registry).not.toHaveProperty("reviews")
    expect(Api.routes.registry).not.toHaveProperty("acceptReview")
  })

  test("auth schemes cover apiKey, bearer, basic and oauth2 with exact host bindings", () => {
    const apiKey = Toolbox.AuthScheme.parse({
      id: "orders_key",
      type: "apiKey",
      name: "X-Api-Key",
      hosts: ["api.orders.example.com"],
    })
    expect(apiKey).toMatchObject({
      id: "orders_key",
      type: "apiKey",
      in: "header",
      name: "X-Api-Key",
      hosts: ["api.orders.example.com"],
      scheme: "https",
    })
    expect(
      Toolbox.AuthScheme.parse({ id: "orders_bearer", type: "bearer", hosts: ["127.0.0.1:8443"], scheme: "http" }),
    ).toMatchObject({ type: "bearer", hosts: ["127.0.0.1:8443"], scheme: "http" })
    expect(
      Toolbox.AuthScheme.parse({ id: "orders_basic", type: "basic", hosts: ["api.orders.example.com"] }).type,
    ).toBe("basic")
    const oauth = Toolbox.AuthScheme.parse({
      id: "orders_oauth",
      type: "oauth2",
      flow: "authorizationCode",
      authorizationUrl: "https://auth.example.com/authorize",
      tokenUrl: "https://auth.example.com/token",
      scopes: ["orders.read"],
      hosts: ["api.orders.example.com"],
    })
    expect(oauth).toMatchObject({
      id: "orders_oauth",
      type: "oauth2",
      flow: "authorizationCode",
      scopes: ["orders.read"],
    })
    expect(
      Toolbox.AuthScheme.parse({
        id: "orders_client",
        type: "oauth2",
        flow: "clientCredentials",
        tokenUrl: "https://auth.example.com/token",
        hosts: ["api.orders.example.com"],
      }),
    ).toMatchObject({ flow: "clientCredentials", scopes: [] })
  })

  test("auth schemes reject wildcard, upper-case, suffixed or scheme-bearing hosts and bad OAuth URLs", () => {
    for (const host of [
      "*.orders.example.com",
      "Orders.Example.com",
      "https://api.orders.example.com",
      "api.orders.example.com/path",
      "user@api.orders.example.com",
      "api.orders.example.com:99999",
      ".orders.example.com",
      "api.orders.example.com.",
    ]) {
      expect(Toolbox.AuthScheme.safeParse({ id: "orders_key", type: "bearer", hosts: [host] }).success, host).toBe(
        false,
      )
    }
    expect(Toolbox.AuthScheme.safeParse({ id: "orders_key", type: "bearer", hosts: [] }).success).toBe(false)
    const oauth = {
      id: "orders_oauth",
      type: "oauth2",
      flow: "authorizationCode",
      authorizationUrl: "https://auth.example.com/authorize",
      tokenUrl: "https://auth.example.com/token",
      hosts: ["api.orders.example.com"],
    }
    expect(Toolbox.AuthScheme.safeParse({ ...oauth, authorizationUrl: undefined }).success).toBe(false)
    expect(
      Toolbox.AuthScheme.safeParse({
        ...oauth,
        flow: "clientCredentials",
        authorizationUrl: "https://auth.example.com/authorize",
      }).success,
    ).toBe(false)
    for (const url of [
      "http://auth.example.com/token",
      "https://user:pass@auth.example.com/token",
      "https://auth.example.com/token?x=1",
      "https://auth.example.com/token#frag",
      "not a url",
    ]) {
      expect(Toolbox.AuthScheme.safeParse({ ...oauth, tokenUrl: url }).success, url).toBe(false)
    }
    expect(
      Toolbox.AuthScheme.safeParse({
        id: "orders_oauth",
        type: "oauth2",
        flow: "implicit",
        tokenUrl: oauth.tokenUrl,
        hosts: ["api.orders.example.com"],
      }).success,
    ).toBe(false)
  })

  test("toolbox specs allow omitted auth and reject duplicate scheme ids", () => {
    expect(Toolbox.Spec.parse({ name: "orders", prefix: "orders" }).auth).toBeUndefined()
    const scheme = {
      id: "orders_oauth",
      type: "oauth2",
      flow: "clientCredentials",
      tokenUrl: "https://auth.example.com/token",
      hosts: ["api.orders.example.com"],
    }
    expect(
      Toolbox.Spec.safeParse({
        name: "orders",
        prefix: "orders",
        auth: [scheme, scheme],
      }).success,
    ).toBe(false)
  })

  test("agent toolbox refs map auth scheme ids to shared, per-user or explicit allowShared modes", () => {
    const ref: AgentSpec.ToolboxRef = {
      toolbox: "tbx_00000000-0000-7000-8000-000000000001",
      version: 2,
      auth: {
        orders_key: "shared",
        orders_oauth: "per-user",
        orders_admin: { mode: "per-user", allowShared: true },
      },
    }
    expect(AgentSpec.ToolboxRef.parse(ref).auth).toEqual(ref.auth)
    expect(
      AgentSpec.ToolboxRef.safeParse({
        ...ref,
        auth: { orders_key: "per-user", orders_admin: { mode: "per-user", allowShared: false } },
      }).success,
    ).toBe(false)
    expect(AgentSpec.ToolboxRef.safeParse({ ...ref, auth: { "Bad Scheme": "shared" } }).success).toBe(false)
    expect(AgentSpec.ToolboxRef.safeParse({ ...ref, auth: { orders_key: "impersonate" } }).success).toBe(false)
  })

  test("toolbox visibility, maintainers and saved test cases live in the contract", () => {
    const userID = Id.create("user")
    expect(Toolbox.Visibility.safeParse("private").success).toBe(true)
    expect(Toolbox.Visibility.safeParse("org").success).toBe(true)
    expect(Toolbox.Visibility.safeParse("public").success).toBe(false)
    expect(Toolbox.MaintainersInput.parse({ maintainers: [userID], visibility: "org" })).toEqual({
      maintainers: [userID],
      visibility: "org",
    })
    expect(Toolbox.MaintainersInput.safeParse({ maintainers: [], visibility: "private" }).success).toBe(false)

    const spec = Toolbox.Spec.parse({
      name: "orders",
      prefix: "orders",
      tests: [
        {
          operation: "get_order",
          arguments: { order_id: "ord_1" },
          assertions: [
            { status: "2xx", matchesOutputSchema: true },
            { path: "$.items", exists: true },
            { path: "$.status", equals: "open" },
          ],
        },
      ],
    })
    expect(Toolbox.Assertion.parse({ status: 200 })).toEqual({ status: 200 })
    expect(Toolbox.Assertion.safeParse({ status: 99 }).success).toBe(false)
    expect(spec.tests).toEqual([
      {
        operation: "get_order",
        arguments: { order_id: "ord_1" },
        assertions: [
          { status: "2xx", matchesOutputSchema: true },
          { path: "$.items", exists: true },
          { path: "$.status", equals: "open" },
        ],
      },
    ])
    expect(Toolbox.TestCase.parse({ operation: "get_order" })).toEqual({
      operation: "get_order",
      arguments: {},
      assertions: [],
    })
    expect(Toolbox.TestCase.safeParse({ operation: "get_order", assertions: [{ status: "200" }] }).success).toBe(false)
    expect(Toolbox.TestCase.safeParse({ operation: "Bad Name" }).success).toBe(false)

    const detail = Toolbox.Detail.parse({
      id: Id.create("toolbox"),
      spec: { name: "orders", prefix: "orders" },
      draftVersion: 1,
      draftHash: "a".repeat(64),
      publishedVersion: null,
      publishedHash: null,
      publishedAt: null,
      lastTest: null,
      ownerID: userID,
      ownerName: "Ada",
      visibility: "org",
      maintainers: [{ id: userID, name: "Ada" }],
      reviewState: null,
      review: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    })
    expect(detail.visibility).toBe("org")
    expect(detail.maintainers).toEqual([{ id: userID, name: "Ada" }])
  })

  test("change requests bind reviews to revisions and carry check results", () => {
    const now = "2026-01-01T00:00:00.000Z"
    const userID = Id.create("user")
    const toolboxID = Id.create("toolbox")
    const changeID = Id.create("changeRequest")
    const reviewID = Id.create("toolboxReview")
    expect(ToolboxReview.ChangeState.safeParse("submitted").success).toBe(true)
    expect(ToolboxReview.ChangeState.safeParse("pending").success).toBe(false)

    const review = ToolboxReview.Record.parse({
      id: reviewID,
      toolboxID,
      version: 2,
      hash: "a".repeat(64),
      submitterID: userID,
      submitterName: "Ada",
      state: "pending",
      note: null,
      decisionNote: null,
      reviewerID: null,
      reviewerName: null,
      publishedVersion: null,
      changeID,
      revision: 3,
      createdAt: now,
      decidedAt: null,
    })
    expect(review.revision).toBe(3)
    expect(review.changeID).toBe(changeID)

    const change = Toolbox.ChangeRequest.parse({
      id: changeID,
      toolboxID,
      baseVersion: 2,
      revision: 3,
      state: "submitted",
      spec: { name: "orders", prefix: "orders" },
      hash: "b".repeat(64),
      authorID: userID,
      authorName: "Ada",
      review,
      createdAt: now,
      updatedAt: now,
    })
    expect(change.review?.revision).toBe(3)
    expect(change.state).toBe("submitted")
    expect(Toolbox.OpenChangeInput.safeParse({ baseVersion: 0 }).success).toBe(false)
    expect(Toolbox.OpenChangeInput.parse({ baseVersion: 2, title: " Add orders " })).toMatchObject({
      baseVersion: 2,
      title: "Add orders",
    })
    expect(
      Toolbox.UpdateChangeInput.parse({ name: "orders", prefix: "orders", expectedRevision: 3 }).expectedRevision,
    ).toBe(3)
    expect(Toolbox.ForkInput.safeParse({ name: "orders2", prefix: "Bad Prefix" }).success).toBe(false)
    expect(Toolbox.ForkInput.parse({ name: "orders2", prefix: "orders2", version: 2 })).toMatchObject({
      name: "orders2",
      prefix: "orders2",
      version: 2,
    })
    expect(ToolboxReview.ChangeSubmitInput.safeParse({ expectedRevision: 0 }).success).toBe(false)
    expect(ToolboxReview.ChangeSubmitInput.parse({ expectedRevision: 3, note: " ready " })).toEqual({
      expectedRevision: 3,
      note: "ready",
    })
    expect(ToolboxReview.ChangeDecideInput.parse({ expectedRevision: 3 }).expectedRevision).toBe(3)
    expect(ToolboxReview.ChangeRebaseInput.safeParse({ expectedRevision: 1 }).success).toBe(true)
    expect(ToolboxReview.ChangeListQuery.parse({ state: "submitted" })).toEqual({ state: "submitted" })

    const check = Toolbox.Check.parse({
      kind: "test",
      state: "failed",
      revision: 3,
      hash: "b".repeat(64),
      errors: [{ path: ["sources", 0], message: "Broken source" }],
      warnings: [{ severity: "warning", path: ["sources", 0, "name"], message: "Name is the same as the operation" }],
      tests: [
        {
          index: 0,
          operation: "get_order",
          passed: false,
          confirmationRequired: false,
          error: "Unexpected status 500",
        },
      ],
      createdAt: now,
    })
    expect(check.kind).toBe("test")
    expect(check.tests[0]?.passed).toBe(false)
    expect(Toolbox.Check.safeParse({ ...check, kind: "compile" }).success).toBe(false)

    expect(Toolbox.CheckInput.parse({})).toEqual({ confirm: false })
    expect(Toolbox.CheckInput.parse({ confirm: true, confirmationToken: "preview-token" })).toEqual({
      confirm: true,
      confirmationToken: "preview-token",
    })
    expect(Toolbox.CheckInput.safeParse({ confirmationToken: "" }).success).toBe(false)
  })

  test("routes cover change requests, checks, maintainers and fork", () => {
    expect(Api.routes.toolbox.changes).toMatchObject({
      method: "GET",
      path: "/api/toolboxes/:toolboxID/changes",
    })
    expect(Api.routes.toolbox.openChange).toMatchObject({
      method: "POST",
      path: "/api/toolboxes/:toolboxID/changes",
    })
    expect(Api.routes.toolbox.change).toMatchObject({
      method: "GET",
      path: "/api/toolboxes/:toolboxID/changes/:changeID",
    })
    expect(Api.routes.toolbox.updateChange).toMatchObject({
      method: "PUT",
      path: "/api/toolboxes/:toolboxID/changes/:changeID",
    })
    expect(Api.routes.toolbox.runChecks).toMatchObject({
      method: "POST",
      path: "/api/toolboxes/:toolboxID/changes/:changeID/checks",
    })
    for (const action of ["submit", "approve", "reject", "rebase"]) {
      expect(Api.routes.toolbox[`${action}Change` as "submitChange"]).toMatchObject({
        method: "POST",
        path: `/api/toolboxes/:toolboxID/changes/:changeID/${action}`,
      })
    }
    expect(Api.routes.toolbox.maintainers).toMatchObject({
      method: "PUT",
      path: "/api/toolboxes/:toolboxID/maintainers",
    })
    expect(Api.routes.toolbox.fork).toMatchObject({
      method: "POST",
      path: "/api/toolboxes/:toolboxID/fork",
    })
  })

  test("parses composite tools, mapping values and default spec lists", () => {
    const spec = Toolbox.Spec.parse({
      name: "travel",
      prefix: "travel",
    })
    expect(spec.composites).toEqual([])
    const composite = Toolbox.Composite.parse({
      name: "rebook_flight",
      description: "Change an existing flight booking to the cheapest matching alternative.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["bookingID"],
        properties: { bookingID: { type: "string", description: "Existing booking identifier." } },
      },
      steps: [
        {
          id: "booking",
          operation: "get_booking",
          input: { booking_id: { input: "$.bookingID" } },
          successCriteria: [{ status: 200 }, { path: "$.status", equals: "CONFIRMED" }],
        },
        {
          id: "change",
          operation: "change_booking",
          input: {
            booking_id: { input: "$.bookingID" },
            fare_id: { step: "booking", output: "$.fareId" },
            dry_run: { const: false },
          },
        },
      ],
      output: { pnr: { step: "change", output: "$.pnr" } },
    })
    expect(composite.timeoutMs).toBe(30_000)
    expect(composite.steps[0]?.input).toEqual({ booking_id: { input: "$.bookingID" } })
    expect(Toolbox.Value.safeParse({ step: "booking", status: true }).success).toBe(true)
    expect(Toolbox.Composite.safeParse({ ...composite, steps: [] }).success).toBe(false)
    expect(Toolbox.Composite.safeParse({ ...composite, risk: "read" }).success).toBe(false)
  })
})

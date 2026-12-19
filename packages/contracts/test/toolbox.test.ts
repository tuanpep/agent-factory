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
})

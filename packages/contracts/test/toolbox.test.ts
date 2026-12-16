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
  })

  test("catalog tool carries definition, source, risk, pin and matching permission patterns", () => {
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
      risk: "write",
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
    expect(Api.routes.catalog.tools).toMatchObject({ method: "GET", path: "/api/catalog/tools" })
  })
})

import { describe, expect, test } from "bun:test"

import { Api } from "../src/api"
import { OpenApi } from "../src/openapi"
import { Toolbox } from "../src/toolbox"

describe("OpenApi contracts", () => {
  test("parses import input defaults and requires a document value key", () => {
    expect(OpenApi.Input.parse({ document: { openapi: "3.0.0" } })).toEqual({
      document: { openapi: "3.0.0" },
    })
    expect(
      OpenApi.Input.parse({
        document: {},
        operations: ["GET /orders"],
        expectedDraftVersion: 2,
      }),
    ).toMatchObject({ operations: ["GET /orders"], expectedDraftVersion: 2 })
    expect(OpenApi.Input.safeParse({ document: null, operations: [""] }).success).toBe(false)
  })

  test("parses a candidate, document info and result shape", () => {
    const candidate = OpenApi.Candidate.parse({
      key: "GET /orders",
      name: "list_orders",
      description: "List orders.",
      method: "GET",
      path: "/orders",
      risk: "read",
      category: null,
      compatible: false,
      warnings: [{ path: ["servers"], message: "Relative URL" }],
      operation: null,
    })
    expect(candidate.compatible).toBe(false)
    expect(OpenApi.DocumentInfo.parse({ title: "Orders", version: "1.0", baseUrl: null }).baseUrl).toBeNull()
    const result = OpenApi.Result.parse({
      detail: {
        id: "tbx_00000000-0000-7000-8000-000000000001",
        spec: { name: "orders", prefix: "orders" },
        draftVersion: 1,
        draftHash: "a".repeat(64),
        publishedVersion: null,
        publishedHash: null,
        publishedAt: null,
        lastTest: null,
        ownerID: null,
        ownerName: null,
        reviewState: null,
        review: null,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      info: { title: "Orders", version: "1.0", baseUrl: "https://orders.example" },
      operations: [candidate],
      warnings: [],
      imported: [],
    })
    expect(result.imported).toEqual([])
  })

  test("toolbox import and catalog routes expose their body and query schemas", () => {
    expect(Api.routes.toolbox.import).toMatchObject({
      method: "POST",
      path: "/api/toolboxes/:toolboxID/import",
    })
    expect(Api.routes.toolbox.import.body.safeParse({ document: {} }).success).toBe(true)
    expect(Api.routes.catalog.tools.query.safeParse({ q: "order", category: "travel" }).success).toBe(true)
    expect(Api.routes.catalog.tools.query.safeParse({ q: "x".repeat(201) }).success).toBe(false)
  })
})

describe("OpenAPI source contracts", () => {
  const fileID = "fil_00000000-0000-7000-8000-000000000001"
  const hash = "a".repeat(64)

  test("parses the stored document reference, defaults and overlay curation", () => {
    const source = Toolbox.Spec.parse({
      name: "orders",
      prefix: "orders",
      sources: [
        {
          type: "openapi",
          baseUrl: "https://orders.example",
          document: { fileID, hash },
        },
      ],
    }).sources[0]
    expect(source).toMatchObject({
      type: "openapi",
      id: "openapi",
      name: "OpenAPI",
      baseUrl: "https://orders.example",
      credentials: [],
      allowHosts: [],
      limits: { timeoutMs: 10_000, rateLimitPerMinute: 60 },
      document: { fileID, hash },
      overlay: { overlay: "1.0.0", actions: [] },
      operations: [],
    })
    expect(Toolbox.ToolboxSourceRef.safeParse({ type: "openapi", baseUrl: "https://x" }).success).toBe(false)
    expect(
      Toolbox.OpenApiSource.safeParse({
        type: "openapi",
        baseUrl: "https://x",
        document: { fileID: "fil_not-a-uuid", hash },
      }).success,
    ).toBe(false)
    expect(
      Toolbox.OpenApiSource.safeParse({
        type: "openapi",
        baseUrl: "https://x",
        document: { fileID, hash: "short" },
      }).success,
    ).toBe(false)
  })

  test("validates Overlay 1.0 actions and x-xone-* curation keys", () => {
    const overlay = Toolbox.OpenApiOverlay.parse({
      overlay: "1.0.0",
      info: { title: "Orders curation", version: "1" },
      actions: [
        {
          target: "$.paths['/orders'].get",
          update: {
            "x-xone-include": true,
            "x-xone-name": "list_orders",
            "x-xone-risk": "read",
            "x-xone-select": ["id", "status"],
            description: "List customer orders.",
          },
        },
      ],
    })
    expect(overlay.actions[0]?.update).toMatchObject({
      "x-xone-include": true,
      "x-xone-name": "list_orders",
      "x-xone-select": ["id", "status"],
      description: "List customer orders.",
    })
    expect(Toolbox.OpenApiOverlay.parse({}).actions).toEqual([])
    expect(Toolbox.OpenApiOverlay.safeParse({ overlay: "2.0.0" }).success).toBe(false)
    expect(
      Toolbox.OpenApiOverlay.safeParse({
        actions: [{ target: "$.paths", update: { "x-xone-risk": "admin" } }],
      }).success,
    ).toBe(false)
    expect(
      Toolbox.OpenApiOverlay.safeParse({
        actions: [{ target: "$.paths", update: { "x-xone-name": "Bad Name" } }],
      }).success,
    ).toBe(false)
    expect(
      Toolbox.OpenApiOverlay.safeParse({
        actions: [{ target: "$.paths", update: { "x-xone-select": [""] } }],
      }).success,
    ).toBe(false)
  })
})

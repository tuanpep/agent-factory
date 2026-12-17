import { describe, expect, test } from "bun:test"

import { Api } from "../src/api"
import { OpenApi } from "../src/openapi"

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

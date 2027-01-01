import { describe, expect, test } from "bun:test"

import { Api } from "../src/api"
import { ToolboxManifest } from "../src/toolbox-manifest"

const manifest = {
  apiVersion: "xone.dev/toolbox/v1",
  name: "orders",
  prefix: "orders",
  title: "Orders API",
  description: "Read and update customer orders.",
  category: "commerce",
  version: "1.4.0",
  auth: [
    { id: "orders_key", type: "apiKey", in: "header", name: "X-Api-Key", hosts: ["api.orders.example.com"] },
    {
      id: "orders_oauth",
      type: "oauth2",
      flow: "authorizationCode",
      authorizationUrl: "https://auth.orders.example.com/authorize",
      tokenUrl: "https://auth.orders.example.com/token",
      scopes: ["orders.read"],
      hosts: ["api.orders.example.com"],
    },
  ],
  sources: [
    { type: "openapi", id: "orders", document: "./orders.openapi.json", overlay: "./orders.overlay.yaml" },
    { type: "native", tools: ["get_current_time"] },
  ],
  tests: [
    {
      operation: "get_order",
      arguments: { order_id: "ord_test_1" },
      expect: { status: "2xx", matchesOutputSchema: true },
    },
  ],
}

describe("ToolboxManifest contracts", () => {
  test("parses a full manifest with defaults and strict API version", () => {
    const parsed = ToolboxManifest.Info.parse(manifest)
    expect(parsed).toMatchObject({
      apiVersion: "xone.dev/toolbox/v1",
      name: "orders",
      prefix: "orders",
      title: "Orders API",
      category: "commerce",
      version: "1.4.0",
    })
    expect(parsed.auth[0]).toMatchObject({ type: "apiKey", in: "header", name: "X-Api-Key" })
    expect(parsed.sources[0]).toMatchObject({ type: "openapi", id: "orders", document: "./orders.openapi.json" })
    expect(parsed.tests[0]).toMatchObject({
      operation: "get_order",
      arguments: { order_id: "ord_test_1" },
      expect: { status: "2xx", matchesOutputSchema: true },
    })

    expect(
      ToolboxManifest.Info.parse({
        apiVersion: "xone.dev/toolbox/v1",
        name: "orders",
        prefix: "orders",
      }),
    ).toEqual({
      apiVersion: "xone.dev/toolbox/v1",
      name: "orders",
      prefix: "orders",
      title: "",
      description: "",
      category: "common",
      auth: [],
      sources: [],
      composites: [],
      tests: [],
    })
    expect(ToolboxManifest.Info.safeParse({ ...manifest, apiVersion: "xone.dev/toolbox/v2" }).success).toBe(false)
  })

  test("refuses unknown keys with their field paths", () => {
    expect(
      ToolboxManifest.parse({
        ...manifest,
        extra: true,
        sources: [{ type: "openapi", document: "./orders.json", documentVersion: 2 }],
        auth: [{ id: "orders_key", type: "apiKey", name: "X-Api-Key", hosts: ["orders.example.com"], secret: "X" }],
        tests: [{ operation: "get_order", timeoutMs: 1000 }],
      }),
    ).toEqual({
      errors: [
        { path: ["auth", 0, "secret"], message: 'Unrecognized key: "secret"' },
        { path: ["sources", 0, "documentVersion"], message: 'Unrecognized key: "documentVersion"' },
        { path: ["tests", 0, "timeoutMs"], message: 'Unrecognized key: "timeoutMs"' },
        { path: ["extra"], message: 'Unrecognized key: "extra"' },
      ],
    })
    const parsed = ToolboxManifest.parse(manifest)
    if ("errors" in parsed) throw new Error("Expected a valid manifest")
    expect(parsed.manifest.name).toBe("orders")
  })

  test("requires an authorization URL for an authorization code flow", () => {
    const result = ToolboxManifest.parse({
      apiVersion: "xone.dev/toolbox/v1",
      name: "orders",
      prefix: "orders",
      auth: [
        {
          id: "orders_oauth",
          type: "oauth2",
          flow: "authorizationCode",
          tokenUrl: "https://auth.orders.example.com/token",
          hosts: ["api.orders.example.com"],
        },
      ],
    })
    expect("errors" in result && result.errors).toEqual([
      { path: ["auth", 0, "authorizationUrl"], message: "An authorizationCode flow needs an authorizationUrl" },
    ])
  })

  test("accepts version on import and strips it, while keeping the optional target toolbox", () => {
    const imported = ToolboxManifest.ImportInput.parse({
      manifest,
      toolboxID: "tbx_00000000-0000-7000-8000-000000000001",
      expectedDraftVersion: 3,
    })
    expect(imported.manifest).not.toHaveProperty("version")
    expect(imported).toMatchObject({
      toolboxID: "tbx_00000000-0000-7000-8000-000000000001",
      expectedDraftVersion: 3,
      manifest: { name: "orders", prefix: "orders" },
    })
    expect(ToolboxManifest.ImportInput.parse({ manifest }).manifest).not.toHaveProperty("version")
    expect(
      ToolboxManifest.ImportInput.safeParse({ manifest, target: "tbx_00000000-0000-7000-8000-000000000001" }).success,
    ).toBe(false)
  })

  test("routes import and export manifests", () => {
    expect(Api.routes.toolbox.importManifest).toMatchObject({ method: "POST", path: "/api/toolboxes/import" })
    expect(Api.routes.toolbox.importManifest.body.safeParse({ manifest }).success).toBe(true)
    expect(Api.routes.toolbox.export).toMatchObject({
      method: "GET",
      path: "/api/toolboxes/:toolboxID/export",
    })
    expect(Api.routes.toolbox.export.query.parse({ version: "1.4.0" })).toEqual({ version: "1.4.0" })
    expect(Api.routes.toolbox.export.query.parse({})).toEqual({})
    expect(Api.routes.toolbox.export.response.safeParse(manifest).success).toBe(true)
  })
})

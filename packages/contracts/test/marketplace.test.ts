import { describe, expect, test } from "bun:test"

import { Api } from "../src/api"
import { Marketplace } from "../src/marketplace"

describe("Marketplace contracts", () => {
  test("lists curated routes and accepts a custom HTTP draft", () => {
    expect(Api.routes.marketplace.list).toMatchObject({ method: "GET", path: "/api/marketplace" })
    expect(Api.routes.marketplace.add).toMatchObject({ method: "POST", path: "/api/marketplace/:entryID/add" })
    expect(Api.routes.marketplace.custom).toMatchObject({ method: "POST", path: "/api/marketplace/custom" })
    expect(
      Marketplace.CustomInput.parse({
        kind: "api",
        name: "orders",
        prefix: "orders",
        baseUrl: "https://api.orders.example.com",
        operationName: "list_orders",
        operationDescription: "List orders.",
        method: "GET",
        path: "/orders",
        auth: { type: "bearer" },
      }).kind,
    ).toBe("api")
  })

  test("rejects MCP URLs that embed environment references", () => {
    expect(
      Marketplace.CustomInput.safeParse({
        kind: "mcp",
        name: "docs",
        prefix: "docs",
        url: "https://mcp.example/${env:TOKEN}",
      }).success,
    ).toBe(false)
  })
})

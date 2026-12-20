import { describe, expect, test } from "bun:test"

import { Toolbox } from "@xone/contracts/toolbox"

import { HttpOperation } from "../src/http-operation"
import { call } from "./lib/project"

function operation(name: string, method: Toolbox.HttpMethod, risk: Toolbox.Risk) {
  return {
    name,
    description: `Call ${name}.`,
    method,
    path: `/${name}`,
    parameters: { type: "object", additionalProperties: false, properties: {} },
    fixed: { query: {} },
    response: { maxBytes: 2000 },
    risk,
  }
}

describe("HttpOperation effects and idempotency keys", () => {
  test("maps HTTP methods to read, idempotent and unsafe effects", () => {
    const host = "127.0.0.1"
    const source = Toolbox.ApiSource.parse({
      type: "api",
      id: "orders",
      name: "Orders",
      baseUrl: `http://${host}:1`,
      operations: [
        operation("lookup", "GET", "read"),
        operation("replace", "PUT", "write"),
        operation("remove", "DELETE", "destructive"),
        operation("create", "POST", "write"),
        operation("patch", "PATCH", "write"),
      ],
    })
    const tools = HttpOperation.tools({
      prefix: "orders",
      source,
      resolveSecret: () => "",
      approvedInternalHosts: [host],
    })
    expect(tools.map((tool) => [tool.name, tool.effect])).toEqual([
      ["orders_lookup", "read"],
      ["orders_replace", "idempotent"],
      ["orders_remove", "idempotent"],
      ["orders_create", "unsafe"],
      ["orders_patch", "unsafe"],
    ])
    expect(tools.map((tool) => tool.readOnly)).toEqual([true, false, false, false, false])
  })

  test("does not classify a GET operation with write or destructive risk as a read", () => {
    const host = "127.0.0.1"
    const source = Toolbox.ApiSource.parse({
      type: "api",
      id: "orders",
      name: "Orders",
      baseUrl: `http://${host}:1`,
      operations: [operation("mutate", "GET", "write"), operation("wipe", "GET", "destructive")],
    })
    const tools = HttpOperation.tools({
      prefix: "orders",
      source,
      resolveSecret: () => "",
      approvedInternalHosts: [host],
    })
    expect(tools.map((tool) => [tool.name, tool.effect, tool.readOnly])).toEqual([
      ["orders_mutate", "unsafe", false],
      ["orders_wipe", "unsafe", false],
    ])
  })

  test("sends the call context idempotency key as Idempotency-Key", async () => {
    const seen: (string | null)[] = []
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        seen.push(request.headers.get("idempotency-key"))
        return Response.json({ ok: true })
      },
    })
    try {
      const host = "127.0.0.1"
      const source = Toolbox.ApiSource.parse({
        type: "api",
        id: "orders",
        name: "Orders",
        baseUrl: `http://${host}:${server.port}`,
        limits: { rateLimitPerMinute: 0 },
        operations: [operation("create", "POST", "write")],
      })
      const tools = HttpOperation.tools({
        prefix: "orders",
        source,
        resolveSecret: () => "",
        approvedInternalHosts: [host],
      })
      const outcome = await call(tools, "orders_create", {})
      expect(outcome.isError).toBe(false)
      expect(seen).toEqual(["run_1:c1"])
    } finally {
      server.stop(true)
    }
  })
})

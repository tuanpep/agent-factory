import { describe, expect, test } from "bun:test"

import { Toolbox } from "@xone/contracts/toolbox"

import { Hash } from "../src/hash"
import { ToolboxChecks } from "../src/toolbox-checks"

const token = "orders-secret-token"
const otherSecret = "other-known-secret"
const quotedSecret = 'abc"def\\ghi'
const syntaxSecret = '","'

function operation(overrides: Record<string, unknown> = {}) {
  return {
    name: "get_order",
    description: "Look up one order.",
    method: "GET",
    path: "/orders/{id}",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: {
        id: { type: "string", description: "Order ID." },
        note: { type: "string", description: "Optional note." },
      },
    },
    fixed: { query: {} },
    response: { select: ["id", "status", "items"], maxBytes: 2000 },
    risk: "read",
    ...overrides,
  }
}

function createOperation() {
  return operation({
    name: "create_order",
    description: "Create one order.",
    method: "POST",
    path: "/orders",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["title"],
      properties: { title: { type: "string", description: "Order title." } },
    },
    fixed: { query: {} },
    response: { select: ["id", "title"], maxBytes: 2000 },
    risk: "write",
  })
}

function deleteOperation() {
  return operation({
    name: "delete_order",
    description: "Delete one order.",
    method: "DELETE",
    path: "/orders/{id}",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: { id: { type: "string", description: "Order ID." } },
    },
    fixed: { query: {} },
    response: { select: ["deleted", "id"], maxBytes: 2000 },
    risk: "destructive",
  })
}

function apiSpec(baseUrl: string, operations: object[], tests?: object[], overrides: object = {}) {
  const url = new URL(baseUrl)
  return Toolbox.Spec.parse({
    name: "orders",
    description: "Read orders.",
    category: "orders",
    prefix: "orders",
    sources: [
      {
        type: "api",
        id: "orders",
        name: "Orders",
        baseUrl,
        credentials: [
          {
            secret: "ORDERS_TOKEN",
            header: "Authorization",
            prefix: "Bearer ",
            host: url.hostname,
            scheme: url.protocol.slice(0, -1),
          },
        ],
        allowHosts: [],
        limits: {
          timeoutMs: 5000,
          maxRequestBytes: 4096,
          maxResponseBytes: 4096,
          maxRedirects: 3,
          retries: 0,
          rateLimitPerMinute: 0,
        },
        operations,
      },
    ],
    ...(tests ? { tests } : {}),
    ...overrides,
  })
}

function serve() {
  const seen: { method: string; path: string; auth: string | null }[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url)
      const body = request.method === "GET" || request.method === "DELETE" ? "" : await request.text()
      seen.push({ method: request.method, path: url.pathname, auth: request.headers.get("authorization") })
      if (url.pathname === "/orders" && request.method === "POST") {
        const parsed = JSON.parse(body) as { title: string }
        return Response.json({ id: "new", title: parsed.title, status: "created" })
      }
      if (url.pathname.startsWith("/orders/")) {
        const id = decodeURIComponent(url.pathname.slice("/orders/".length))
        if (request.method === "DELETE") return Response.json({ deleted: true, id })
        return Response.json({ id, status: "paid", items: [{ sku: "a" }], token, other: otherSecret })
      }
      if (url.pathname === "/escape-secret")
        return Response.json({
          id: "1",
          echo: quotedSecret,
          nested: { value: `x${quotedSecret}y` },
          syntax: syntaxSecret,
        })
      if (url.pathname === "/missing") return new Response("no", { status: 404 })
      return new Response("ok")
    },
  })
  return { server, seen, url: `http://127.0.0.1:${server.port}` }
}

function run(spec: Toolbox.Spec, overrides: Partial<ToolboxChecks.RunOptions> = {}) {
  return ToolboxChecks.runChecks(spec, {
    revision: 1,
    hash: Hash.sha256(spec),
    resolveSecret: (name) => {
      if (name === "ORDERS_TOKEN") return token
      throw new Error(`Unknown secret ${name}`)
    },
    approvedInternalHosts: ["127.0.0.1"],
    knownSecrets: [token, otherSecret],
    ...overrides,
  })
}

describe("ToolboxChecks", () => {
  test("runs validation, lint and read-only saved tests with status, schema and path assertions", async () => {
    const ctx = serve()
    try {
      const spec = apiSpec(
        ctx.url,
        [operation()],
        [
          {
            operation: "get_order",
            arguments: { id: "42" },
            assertions: [
              { status: "2xx" },
              { matchesOutputSchema: true },
              { path: "$.id", equals: "42" },
              { path: "$.items", exists: true },
              { path: "$.missing", exists: false },
            ],
          },
        ],
      )
      const checks = await run(spec, {
        outputSchemas: {
          get_order: {
            type: "object",
            additionalProperties: false,
            required: ["id", "status", "items"],
            properties: {
              id: { type: "string" },
              status: { type: "string" },
              items: {
                type: "array",
                items: {
                  type: "object",
                  additionalProperties: false,
                  properties: { sku: { type: "string" } },
                  required: ["sku"],
                },
              },
            },
          },
        },
      })
      expect(checks.map((check) => [check.kind, check.state])).toEqual([
        ["validation", "passed"],
        ["lint", "passed"],
        ["test", "passed"],
      ])
      expect(checks.every((check) => check.revision === 1 && check.hash === Hash.sha256(spec))).toBe(true)
      const testCheck = checks.find((check) => check.kind === "test")!
      expect(testCheck.tests).toHaveLength(1)
      expect(testCheck.tests[0]).toMatchObject({
        index: 0,
        operation: "get_order",
        passed: true,
        confirmationRequired: false,
      })
      expect(JSON.parse(testCheck.tests[0]!.result!.output!)).toEqual({
        id: "42",
        status: "paid",
        items: [{ sku: "a" }],
      })
      expect(ctx.seen).toHaveLength(1)
      expect(ctx.seen[0]).toMatchObject({ method: "GET", path: "/orders/42", auth: `Bearer ${token}` })
    } finally {
      ctx.server.stop(true)
    }
  })

  test("failed assertions and unexpected error statuses fail the test check", async () => {
    const ctx = serve()
    try {
      const notFound = operation({
        name: "not_found",
        description: "Look up a missing resource.",
        path: "/missing",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
        response: { maxBytes: 2000 },
      })
      const spec = apiSpec(
        ctx.url,
        [operation(), notFound],
        [
          {
            operation: "get_order",
            arguments: { id: "42" },
            assertions: [{ status: "4xx" }, { path: "$.id", equals: "other" }],
          },
          { operation: "not_found", arguments: {}, assertions: [{ status: "4xx" }] },
          { operation: "not_found", arguments: {}, assertions: [] },
        ],
      )
      const checks = await run(spec)
      const testCheck = checks.find((check) => check.kind === "test")!
      expect(testCheck.state).toBe("failed")
      expect(testCheck.tests[0]!.passed).toBe(false)
      expect(testCheck.tests[0]!.error).toContain("status 4xx")
      expect(testCheck.tests[0]!.error).toContain("$.id")
      expect(testCheck.tests[1]).toMatchObject({ passed: true })
      expect(testCheck.tests[2]).toMatchObject({
        passed: false,
        error: expect.stringContaining("404"),
      })
    } finally {
      ctx.server.stop(true)
    }
  })

  test("missing output schema or non-JSON output fails schema and path assertions", async () => {
    const ctx = serve()
    try {
      const text = operation({
        name: "text",
        description: "Return plain text.",
        path: "/missing",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
        response: { maxBytes: 2000 },
      })
      const spec = apiSpec(
        ctx.url,
        [text],
        [
          {
            operation: "text",
            arguments: {},
            assertions: [{ status: "4xx" }, { matchesOutputSchema: true }, { path: "$.id", exists: true }],
          },
        ],
      )
      const checks = await run(spec)
      const failure = checks.find((check) => check.kind === "test")!.tests[0]!
      expect(failure.passed).toBe(false)
      expect(failure.error).toContain("no output schema")
      expect(failure.error).toContain("not JSON")
    } finally {
      ctx.server.stop(true)
    }
  })

  test("write and destructive saved tests keep the confirmation token flow", async () => {
    const ctx = serve()
    try {
      const spec = apiSpec(
        ctx.url,
        [operation(), createOperation(), deleteOperation()],
        [
          { operation: "get_order", arguments: { id: "42" }, assertions: [{ status: "2xx" }] },
          {
            operation: "create_order",
            arguments: { title: "Book" },
            assertions: [{ status: "2xx" }, { path: "$.id", equals: "new" }],
          },
          {
            operation: "delete_order",
            arguments: { id: "9" },
            assertions: [{ status: "2xx" }, { path: "$.deleted", equals: true }],
          },
        ],
      )
      const confirmations: ToolboxChecks.Confirmations = new Map()
      const preview = await run(spec, { confirmations })
      expect(ctx.seen).toHaveLength(1)
      expect(ctx.seen[0]!.method).toBe("GET")
      const previewTest = preview.find((check) => check.kind === "test")!
      expect(previewTest.state).toBe("failed")
      expect(previewTest.tests[0]).toMatchObject({ passed: true })
      expect(previewTest.tests[1]).toMatchObject({ passed: false, confirmationRequired: true })
      expect(previewTest.tests[2]).toMatchObject({ passed: false, confirmationRequired: true })
      const previewToken = previewTest.tests[1]!.result?.confirmationToken
      expect(previewToken).toBeTruthy()
      expect(previewTest.tests[2]!.result?.confirmationToken).toBe(previewToken)
      expect(previewTest.tests[1]!.result?.request).toMatchObject({
        method: "POST",
        url: `${ctx.url}/orders`,
        headers: { Authorization: "Bearer ${secret:ORDERS_TOKEN}" },
      })
      expect(JSON.stringify(preview)).not.toContain(token)

      const missing = await run(spec, { confirm: true, confirmations })
      expect(missing.find((check) => check.kind === "test")).toMatchObject({
        state: "failed",
        errors: [{ path: ["confirmationToken"], message: expect.stringContaining("required") }],
      })
      expect(ctx.seen).toHaveLength(1)

      const changed = await run(spec, {
        revision: 2,
        confirm: true,
        confirmationToken: previewToken,
        confirmations,
      })
      expect(changed.find((check) => check.kind === "test")).toMatchObject({
        state: "failed",
        errors: [{ path: ["confirmationToken"], message: expect.stringContaining("changed") }],
      })
      expect(ctx.seen).toHaveLength(1)

      const confirmed = await run(spec, {
        confirm: true,
        confirmationToken: previewToken,
        confirmations,
      })
      const confirmedTest = confirmed.find((check) => check.kind === "test")!
      expect(confirmedTest.state).toBe("passed")
      expect(confirmedTest.tests.every((entry) => entry.passed)).toBe(true)
      expect(ctx.seen.map((entry) => entry.method)).toEqual(["GET", "GET", "POST", "DELETE"])

      const reused = await run(spec, {
        confirm: true,
        confirmationToken: previewToken,
        confirmations,
      })
      expect(reused.find((check) => check.kind === "test")).toMatchObject({
        state: "failed",
        errors: [{ path: ["confirmationToken"], message: expect.stringContaining("Unknown") }],
      })
      expect(ctx.seen).toHaveLength(4)
    } finally {
      ctx.server.stop(true)
    }
  })

  test("an expired check confirmation token is rejected without running tests", async () => {
    const ctx = serve()
    try {
      const spec = apiSpec(
        ctx.url,
        [createOperation()],
        [
          {
            operation: "create_order",
            arguments: { title: "Book" },
            assertions: [{ status: "2xx" }],
          },
        ],
      )
      const confirmations: ToolboxChecks.Confirmations = new Map()
      let clock = 1000
      const options = { now: () => clock, confirmationTtlMs: 100, confirmations }
      const preview = await run(spec, options)
      const previewToken = preview.find((check) => check.kind === "test")!.tests[0]!.result?.confirmationToken
      expect(previewToken).toBeTruthy()
      clock += 101
      const expired = await run(spec, { ...options, confirm: true, confirmationToken: previewToken })
      expect(expired.find((check) => check.kind === "test")).toMatchObject({
        state: "failed",
        errors: [{ path: ["confirmationToken"], message: expect.stringContaining("expired") }],
      })
      expect(ctx.seen).toEqual([])
    } finally {
      ctx.server.stop(true)
    }
  })

  test("records redacted fixtures from live tests and replays saved checks without the network", async () => {
    const ctx = serve()
    try {
      const field = operation({
        name: "field",
        description: "Read selected order fields.",
        response: { select: ["id", "status", "items", "token", "other"], maxBytes: 2000 },
      })
      const spec = apiSpec(
        ctx.url,
        [field],
        [
          {
            operation: "field",
            arguments: { id: "42" },
            assertions: [
              { status: "2xx" },
              { path: "$.id", equals: "42" },
              { path: "$.token", equals: "***" },
              { path: "$.other", equals: "***" },
            ],
          },
        ],
      )
      const source = spec.sources[0]!
      if (source.type !== "api") throw new Error("Expected an API source")
      const live = await ToolboxChecks.recordLive(
        {
          prefix: "orders",
          source,
          operation: source.operations[0]!,
          resolveSecret: () => token,
          approvedInternalHosts: ["127.0.0.1"],
          knownSecrets: [token, otherSecret],
        },
        { id: "42" },
        [token, otherSecret],
      )
      expect(live.result.status).toBe(200)
      expect(live.result.output).not.toContain(token)
      expect(live.result.output).not.toContain(otherSecret)
      expect(live.fixture.status).toBe(200)
      expect(live.fixture.body).toContain("***")
      const serialized = JSON.stringify(live.fixture)
      expect(serialized).not.toContain(token)
      expect(serialized).not.toContain(otherSecret)
      expect(live.fixture.request?.headers.Authorization).toBe("Bearer ${secret:ORDERS_TOKEN}")
      expect(ctx.seen).toHaveLength(1)

      const replayed = await run(spec, { replay: true, fixtures: [live.fixture] })
      const replayedCheck = replayed.find((check) => check.kind === "test")!
      expect(replayedCheck.state).toBe("passed")
      expect(replayedCheck.tests[0]).toMatchObject({ passed: true })
      expect(JSON.parse(replayedCheck.tests[0]!.result!.output!)).toMatchObject({
        id: "42",
        token: "***",
        other: "***",
      })
      expect(ctx.seen).toHaveLength(1)

      const missing = await run(spec, { replay: true, fixtures: [] })
      expect(missing.find((check) => check.kind === "test")).toMatchObject({
        state: "failed",
        tests: [{ passed: false, error: expect.stringContaining("No recorded fixture") }],
      })
      const otherArguments = await run(
        apiSpec(ctx.url, [field], [{ operation: "field", arguments: { id: "43" }, assertions: [{ status: "2xx" }] }]),
        { replay: true, fixtures: [live.fixture] },
      )
      expect(otherArguments.find((check) => check.kind === "test")).toMatchObject({
        state: "failed",
        tests: [{ passed: false, error: expect.stringContaining("No recorded fixture") }],
      })
      expect(ctx.seen).toHaveLength(1)
    } finally {
      ctx.server.stop(true)
    }
  })

  test("recordFixture redacts arguments, request and response with the test record rules", () => {
    const fixture = ToolboxChecks.recordFixture(
      {
        operation: "create_order",
        arguments: { title: otherSecret },
        status: 201,
        body: JSON.stringify({ id: "new", token }),
        request: {
          method: "POST",
          url: `http://api.example.com/orders?key=${otherSecret}`,
          headers: { Authorization: `Bearer ${token}` },
          body: { title: otherSecret },
        },
        recordedAt: "2026-01-01T00:00:00.000Z",
      },
      [token, otherSecret],
    )
    expect(fixture.arguments).toEqual({ title: "***" })
    expect(fixture.body).toBe(JSON.stringify({ id: "new", token: "***" }))
    expect(fixture.request).toEqual({
      method: "POST",
      url: "http://api.example.com/orders?key=***",
      headers: { Authorization: "Bearer ***" },
      body: { title: "***" },
    })
    expect(fixture.recordedAt).toBe("2026-01-01T00:00:00.000Z")
  })

  test("recordFixture redacts JSON-escaped and syntax-character secrets by value", () => {
    const fixture = ToolboxChecks.recordFixture(
      {
        operation: "get_order",
        arguments: { id: "1" },
        status: 200,
        body: JSON.stringify({
          id: "1",
          echo: quotedSecret,
          nested: { value: `x${quotedSecret}y` },
          syntax: syntaxSecret,
        }),
      },
      [quotedSecret, syntaxSecret],
    )
    expect(JSON.parse(fixture.body)).toEqual({
      id: "1",
      echo: "***",
      nested: { value: "x***y" },
      syntax: "***",
    })
    expect(fixture.body).not.toContain(JSON.stringify(quotedSecret).slice(1, -1))
    const plain = ToolboxChecks.recordFixture(
      { operation: "get_order", arguments: { id: "1" }, status: 200, body: `token=${quotedSecret}` },
      [quotedSecret],
    )
    expect(plain.body).toBe("token=***")
  })

  test("recordLive redacts JSON-escaped secrets echoed in a live JSON response", async () => {
    const ctx = serve()
    try {
      const escape = operation({
        name: "escape",
        description: "Echo secrets.",
        path: "/escape-secret",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
        response: { select: ["id", "echo", "nested", "syntax"], maxBytes: 2000 },
      })
      const spec = apiSpec(ctx.url, [escape])
      const source = spec.sources[0]!
      if (source.type !== "api") throw new Error("Expected an API source")
      const live = await ToolboxChecks.recordLive(
        {
          prefix: "orders",
          source,
          operation: source.operations[0]!,
          resolveSecret: () => token,
          approvedInternalHosts: ["127.0.0.1"],
          knownSecrets: [quotedSecret, syntaxSecret],
        },
        {},
        [quotedSecret, syntaxSecret],
      )
      const expected = { id: "1", echo: "***", nested: { value: "x***y" }, syntax: "***" }
      expect(live.result.status).toBe(200)
      expect(live.result.failureKind).toBeUndefined()
      expect(JSON.parse(live.result.body)).toEqual(expected)
      expect(JSON.parse(live.fixture.body)).toEqual(expected)
      const escaped = JSON.stringify(quotedSecret).slice(1, -1)
      expect(live.result.body).not.toContain(escaped)
      expect(live.fixture.body).not.toContain(escaped)
    } finally {
      ctx.server.stop(true)
    }
  })

  test("replay mode still requires confirmation for write and destructive cases", async () => {
    const spec = apiSpec(
      "http://api.example.com",
      [createOperation()],
      [
        {
          operation: "create_order",
          arguments: { title: "Book" },
          assertions: [{ status: "2xx" }, { path: "$.id", equals: "new" }],
        },
      ],
    )
    const fixture: ToolboxChecks.Fixture = {
      operation: "create_order",
      arguments: { title: "Book" },
      status: 201,
      body: JSON.stringify({ id: "new", title: "Book" }),
    }
    const confirmations: ToolboxChecks.Confirmations = new Map()
    const preview = await run(spec, { replay: true, fixtures: [fixture], confirmations })
    const previewTest = preview.find((check) => check.kind === "test")!
    expect(previewTest.state).toBe("failed")
    expect(previewTest.tests[0]).toMatchObject({ passed: false, confirmationRequired: true })
    const previewToken = previewTest.tests[0]!.result?.confirmationToken
    const confirmed = await run(spec, {
      replay: true,
      fixtures: [fixture],
      confirmations,
      confirm: true,
      confirmationToken: previewToken,
    })
    const confirmedTest = confirmed.find((check) => check.kind === "test")!
    expect(confirmedTest.state).toBe("passed")
    expect(confirmedTest.tests[0]).toMatchObject({ passed: true })
  })

  test("replaying a 4xx fixture matches live non-2xx semantics for selected operations", async () => {
    const ctx = serve()
    try {
      const missing = operation({
        name: "missing_select",
        description: "Look up a missing resource.",
        path: "/missing",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
      })
      const statusOnly = apiSpec(
        ctx.url,
        [missing],
        [{ operation: "missing_select", arguments: {}, assertions: [{ status: "4xx" }] }],
      )
      const live = await run(statusOnly)
      expect(live.find((check) => check.kind === "test")).toMatchObject({ state: "passed" })
      expect(ctx.seen).toHaveLength(1)
      const replayed = await run(statusOnly, {
        replay: true,
        fixtures: [{ operation: "missing_select", arguments: {}, status: 404, body: "" }],
      })
      const replayedCheck = replayed.find((check) => check.kind === "test")!
      expect(replayedCheck).toMatchObject({ state: "passed" })
      expect(replayedCheck.tests[0]).toMatchObject({ passed: true })
      expect(replayedCheck.tests[0]!.result?.output).toBeUndefined()
      expect(ctx.seen).toHaveLength(1)

      const pathSpec = apiSpec(
        ctx.url,
        [missing],
        [
          {
            operation: "missing_select",
            arguments: {},
            assertions: [{ status: "4xx" }, { path: "$.status", equals: "gone" }],
          },
        ],
      )
      const pathReplayed = await run(pathSpec, {
        replay: true,
        fixtures: [
          { operation: "missing_select", arguments: {}, status: 404, body: JSON.stringify({ status: "gone" }) },
        ],
      })
      const pathCheck = pathReplayed.find((check) => check.kind === "test")!
      expect(pathCheck.state).toBe("failed")
      expect(pathCheck.tests[0]!.passed).toBe(false)
      expect(pathCheck.tests[0]!.error).toContain("not JSON")
    } finally {
      ctx.server.stop(true)
    }
  })

  test("previews and live checks resolve declared auth schemes and keep their values redacted", async () => {
    const ctx = serve()
    try {
      const schemeSecret = "scheme-check-secret"
      const scheme = Toolbox.AuthScheme.parse({
        id: "orders_auth",
        type: "bearer",
        hosts: [new URL(ctx.url).host],
        scheme: "http",
      })
      const base = apiSpec(
        ctx.url,
        [operation(), createOperation()],
        [
          { operation: "get_order", arguments: { id: "42" }, assertions: [{ status: "2xx" }] },
          { operation: "create_order", arguments: { title: "new" }, assertions: [{ status: "2xx" }] },
        ],
      )
      const source = base.sources[0]
      if (!source || source.type === "native") throw new Error("Expected an API source")
      const spec = Toolbox.Spec.parse({
        ...base,
        auth: [scheme],
        sources: [{ ...source, credentials: [] }],
      })
      const checks = await run(spec, {
        knownSecrets: [token, otherSecret, schemeSecret],
        resolveAuth: () => schemeSecret,
      })
      const testCheck = checks.find((check) => check.kind === "test")!
      const readCase = testCheck.tests.find((entry) => entry.operation === "get_order")!
      const writeCase = testCheck.tests.find((entry) => entry.operation === "create_order")!
      expect(readCase).toMatchObject({ passed: true, confirmationRequired: false })
      expect(readCase.result?.request?.headers.Authorization).toBe("Bearer ${secret:orders_auth}")
      expect(writeCase).toMatchObject({ passed: false, confirmationRequired: true })
      expect(writeCase.result?.request?.headers.Authorization).toBe("Bearer ${secret:orders_auth}")
      expect(ctx.seen.at(-1)?.auth).toBe(`Bearer ${schemeSecret}`)
      expect(JSON.stringify(checks)).not.toContain(schemeSecret)
    } finally {
      ctx.server.stop(true)
    }
  })

  test("validation catches unknown test operations and malformed assertions", async () => {
    const spec = apiSpec(
      "http://api.example.com",
      [operation()],
      [
        { operation: "missing_op", arguments: {}, assertions: [] },
        {
          operation: "get_order",
          arguments: { id: "1" },
          assertions: [{ path: "$.id" }, {}],
        },
      ],
    )
    const checks = await run(spec, { replay: true, fixtures: [] })
    const validation = checks.find((check) => check.kind === "validation")!
    expect(validation.state).toBe("failed")
    expect(validation.errors.map((error) => error.path.join("."))).toEqual(
      expect.arrayContaining(["tests.0.operation", "tests.1.assertions.0.path", "tests.1.assertions.1"]),
    )
  })
})

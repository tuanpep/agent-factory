import { describe, expect, test } from "bun:test"
import { createServer } from "node:http"

import { Toolbox } from "@xone/contracts/toolbox"

import { HttpOperation } from "../src/http-operation"
import { Egress } from "../src/egress"
import { call } from "./lib/project"

const token = "orders-secret-token"
const otherSecret = "other-known-secret"
const quotedSecret = 'abc"def\\ghi'
const syntaxSecret = '","'

function api(baseUrl: string, operations: object[], overrides: object = {}) {
  return Toolbox.ApiSource.parse({
    type: "api" as const,
    id: "orders",
    name: "Orders",
    baseUrl,
    credentials: [
      {
        secret: "ORDERS_TOKEN",
        header: "Authorization",
        prefix: "Bearer ",
        host: new URL(baseUrl).hostname,
        scheme: new URL(baseUrl).protocol.slice(0, -1) as "http" | "https",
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
    ...overrides,
  })
}

function compile(
  baseUrl: string,
  operations: object[],
  overrides: object = {},
  prefix = "orders",
  options: {
    approvedInternalHosts?: string[]
    knownSecrets?: string[]
    auth?: Toolbox.AuthScheme[]
    resolveAuth?: (scheme: Toolbox.AuthScheme) => string | Promise<string>
  } = {},
) {
  const source = api(baseUrl, operations, overrides)
  return HttpOperation.tools({
    toolboxID: "tbx_00000000-0000-7000-8000-000000000001",
    toolboxVersion: 1,
    prefix,
    source,
    resolveSecret: (name) => {
      if (name === "ORDERS_TOKEN") return token
      throw new Error(`Unknown secret ${name}`)
    },
    ...(options.auth ? { auth: options.auth } : {}),
    ...(options.resolveAuth ? { resolveAuth: options.resolveAuth } : {}),
    approvedInternalHosts: options.approvedInternalHosts ?? ["127.0.0.1"],
    ...(options.knownSecrets ? { knownSecrets: options.knownSecrets } : {}),
  })
}

function operation(input: object) {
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
        id: { type: "string", description: "Order ID" },
        note: { type: "string", description: "Optional note" },
      },
    },
    fixed: { query: { expand: "items" } },
    response: { select: ["id", "status", "items"], maxBytes: 2000 },
    risk: "read",
    ...input,
  } as unknown as Toolbox.HttpOperation
}

function serve() {
  const seen: {
    method: string
    url: string
    auth: string | null
    headers: Record<string, string>
    body: string
  }[] = []
  let flaky = 0
  const flakyWrites = new Map<string, number>()
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url)
      const body = request.method === "GET" ? "" : await request.text()
      seen.push({
        method: request.method,
        url: request.url,
        auth: request.headers.get("authorization"),
        headers: Object.fromEntries(request.headers),
        body,
      })
      if (url.pathname === "/echo") {
        return Response.json({
          method: request.method,
          query: url.search,
          headers: Object.fromEntries(request.headers),
          body,
        })
      }
      if (url.pathname === "/orders" && request.method === "POST") {
        const parsed = JSON.parse(body) as { title: string }
        return Response.json({ id: "new", title: parsed.title, seenToken: request.headers.get("authorization") })
      }
      if (url.pathname.startsWith("/orders/")) {
        const id = decodeURIComponent(url.pathname.slice("/orders/".length))
        return Response.json({
          id,
          status: "paid",
          items: [{ sku: "a" }],
          extra: "hidden",
          seenToken: request.headers.get("authorization"),
          query: url.search,
        })
      }
      if (url.pathname === "/redirect") return Response.redirect(new URL("/orders/7", url), 302)
      if (url.pathname === "/loop") return Response.redirect(new URL("/loop", url), 302)
      if (url.pathname === "/big") return new Response("x".repeat(500))
      if (url.pathname === "/text") return new Response(`token=${token}`)
      if (url.pathname === "/slow") {
        await Bun.sleep(150)
        return new Response("late")
      }
      if (url.pathname === "/flaky") {
        flaky++
        return flaky < 3 ? new Response("nope", { status: 500 }) : Response.json({ ok: true })
      }
      if (url.pathname.startsWith("/flaky-write")) {
        const count = (flakyWrites.get(url.pathname) ?? 0) + 1
        flakyWrites.set(url.pathname, count)
        return count < 3 ? new Response("nope", { status: 500 }) : Response.json({ ok: true })
      }
      if (url.pathname === "/dotted")
        return Response.json({ "@odata.context": "ctx", "a.b": "dotted", "a[b]": "bracket", id: "1" })
      if (url.pathname === "/html") return new Response("<html>not json</html>")
      if (url.pathname === "/missing") return new Response("no", { status: 404 })
      if (url.pathname === "/field-secret") return Response.json({ id: "1", token, other: otherSecret })
      if (url.pathname === "/escape-secret")
        return Response.json({
          id: "1",
          echo: quotedSecret,
          nested: { value: `x${quotedSecret}y` },
          syntax: syntaxSecret,
        })
      if (url.pathname === "/status-secret") return new Response("no", { status: 400, statusText: `bad ${token}` })
      if (url.pathname === "/redirect-secret") return Response.redirect(`http://127.0.0.1:1/${token}`, 302)
      return new Response("ok")
    },
  })
  return { server, seen, url: `http://127.0.0.1:${server.port}` }
}

describe("HttpOperation", () => {
  test("maps strict arguments, fixed query, credential header and projects selected response fields", async () => {
    const ctx = serve()
    try {
      const tools = compile(ctx.url, [operation({})])
      const outcome = await call(tools, "orders_get_order", { id: "42", note: null })
      expect(outcome).toEqual({
        output: JSON.stringify({ id: "42", status: "paid", items: [{ sku: "a" }] }),
        isError: false,
      })
      expect(JSON.parse(outcome.output)).not.toHaveProperty("seenToken")
      expect(ctx.seen).toHaveLength(1)
      expect(ctx.seen[0]).toMatchObject({
        method: "GET",
        auth: `Bearer ${token}`,
      })
      expect(new URL(ctx.seen[0]!.url).searchParams.get("expand")).toBe("items")
      expect(tools[0]!.pin).toMatchObject({
        toolboxID: "tbx_00000000-0000-7000-8000-000000000001",
        toolboxVersion: 1,
        sourceID: "orders",
        toolName: "orders_get_order",
      })
      expect(tools[0]!.pin?.definitionHash).toHaveLength(64)
    } finally {
      ctx.server.stop(true)
    }
  })

  test("maps a write operation to a JSON body and redacts secret values from text output", async () => {
    const ctx = serve()
    try {
      const write = operation({
        name: "create_order",
        method: "POST",
        path: "/orders",
        parameters: {
          type: "object",
          additionalProperties: false,
          required: ["title"],
          properties: { title: { type: "string" } },
        },
        fixed: { query: {} },
        response: { select: ["id"], maxBytes: 2000 },
        risk: "write",
      })
      const text = operation({
        name: "read_text",
        path: "/text",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
        response: { maxBytes: 2000 },
      })
      const tools = compile(ctx.url, [write, text])
      const created = await call(tools, "orders_create_order", { title: "Book" })
      expect(JSON.parse(created.output)).toEqual({ id: "new" })
      expect(JSON.parse(ctx.seen[0]!.body)).toEqual({ title: "Book" })
      expect(tools[0]!.readOnly).toBe(false)
      expect(tools[1]!.readOnly).toBe(true)
      const read = await call(tools, "orders_read_text", {})
      expect(read).toEqual({ output: "token=***", isError: false })
    } finally {
      ctx.server.stop(true)
    }
  })

  test("rejects path traversal values before sending a request", async () => {
    const ctx = serve()
    try {
      const tools = compile(ctx.url, [operation({})])
      for (const id of [".", "..", "a/b", "a\\b"]) {
        const outcome = await call(tools, "orders_get_order", { id })
        expect(outcome.isError).toBe(true)
        expect(outcome.output).toContain("Path parameter 'id'")
      }
      expect(ctx.seen).toEqual([])
    } finally {
      ctx.server.stop(true)
    }
  })

  test("follows a same-origin redirect, checks every hop, and limits redirect loops", async () => {
    const ctx = serve()
    try {
      const redirect = operation({
        name: "redirected",
        path: "/redirect",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
      })
      const loop = operation({
        name: "loop",
        path: "/loop",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
        response: { select: ["id"], maxBytes: 2000 },
      })
      const tools = compile(ctx.url, [redirect, loop], { limits: { maxRedirects: 2, rateLimitPerMinute: 0 } })
      const followed = await call(tools, "orders_redirected", {})
      expect(JSON.parse(followed.output)).toMatchObject({ id: "7", status: "paid" })
      const looped = await call(tools, "orders_loop", {})
      expect(looped.isError).toBe(true)
      expect(looped.output).toContain("Too many redirects")
    } finally {
      ctx.server.stop(true)
    }
  })

  test("refuses redirects that leave the API origin", async () => {
    const ctx = serve()
    const other = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json({ id: "away" }) })
    try {
      const away = operation({
        name: "away",
        path: "/away",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
        response: { select: ["id"], maxBytes: 2000 },
      })
      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: () => Response.redirect(new URL(`http://127.0.0.1:${other.port}/elsewhere`), 302),
      })
      try {
        const tools = compile(`http://127.0.0.1:${server.port}`, [away])
        const outcome = await call(tools, "orders_away", {})
        expect(outcome.isError).toBe(true)
        expect(outcome.output).toContain("Redirect left the API origin")
      } finally {
        server.stop(true)
      }
    } finally {
      other.stop(true)
      ctx.server.stop(true)
    }
  })

  test("enforces egress ranges, operator approvals and author allowlists", async () => {
    const ctx = serve()
    try {
      const source = api(ctx.url, [operation({})], { allowHosts: ["127.0.0.1"] })
      expect(
        HttpOperation.validateSpec(
          Toolbox.Spec.parse({
            name: "orders",
            description: "",
            category: "common",
            prefix: "orders",
            enabled: true,
            sources: [source],
          }),
        ),
      ).toEqual([])
      // An author allowlist cannot approve an internal address.
      await expect(Egress.inspect(new URL(`${ctx.url}/orders/1`), { allowHosts: ["127.0.0.1"] })).rejects.toThrow(
        "refused",
      )
      await expect(
        Egress.inspect(new URL(`${ctx.url}/orders/1`), {
          allowHosts: ["127.0.0.1"],
          approvedInternalHosts: ["127.0.0.1"],
        }),
      ).resolves.toMatchObject({ addresses: [{ address: "127.0.0.1", family: 4 }] })
      await expect(
        Egress.inspect(new URL(`${ctx.url}/orders/1`), {
          allowHosts: ["example.com"],
          approvedInternalHosts: ["127.0.0.1"],
        }),
      ).rejects.toThrow("is not allowed")
      const named = await Egress.inspect(new URL(`http://localhost:${ctx.server.port}/orders/1`), {
        approvedInternalHosts: ["localhost"],
      })
      expect(named.addresses.length).toBeGreaterThan(0)
      expect(named.addresses.every((entry) => Egress.blocked(entry.address))).toBe(true)
      const v6 = await Egress.inspect(new URL("http://[::1]/orders/1"), { approvedInternalHosts: ["::1"] })
      expect(v6.addresses).toEqual([{ address: "::1", family: 6 }])
      const tools = HttpOperation.tools({
        prefix: "orders",
        source,
        resolveSecret: () => token,
      })
      const refused = await call(tools, "orders_get_order", { id: "1" })
      expect(refused.isError).toBe(true)
      expect(refused.output).toContain("refused")
    } finally {
      ctx.server.stop(true)
    }
  })

  test("credential host mismatch is a validation error and an execution guard", async () => {
    const ctx = serve()
    try {
      const source = api(ctx.url, [operation({})], {
        credentials: [
          { secret: "ORDERS_TOKEN", header: "Authorization", prefix: "Bearer ", host: "other.example", scheme: "http" },
        ],
      })
      const errors = HttpOperation.validateSpec(
        Toolbox.Spec.parse({
          name: "orders",
          description: "",
          category: "common",
          prefix: "orders",
          enabled: true,
          sources: [source],
        }),
      )
      expect(errors).toEqual([
        {
          path: ["sources", 0, "credentials", 0, "host"],
          message: "Credential host 'other.example' does not match the API base host '127.0.0.1'",
        },
      ])
      const tools = HttpOperation.tools({
        prefix: "orders",
        source,
        resolveSecret: () => token,
        approvedInternalHosts: ["127.0.0.1"],
      })
      const outcome = await call(tools, "orders_get_order", { id: "1" })
      expect(outcome.isError).toBe(true)
      expect(outcome.output).toContain("bound to another host")
      expect(ctx.seen).toEqual([])
    } finally {
      ctx.server.stop(true)
    }
  })

  test("injects apiKey in query only on the exact bound host and scheme and redacts it from output and errors", async () => {
    const queryKey = "orders key+val/="
    const seen: { url: string; query: string | null }[] = []
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        const url = new URL(request.url)
        seen.push({ url: request.url, query: url.searchParams.get("api_key") })
        if (url.pathname === "/away")
          return Response.redirect(
            new URL(`http://127.0.0.1:1/?api_key=${encodeURIComponent(queryKey)}`).toString(),
            302,
          )
        if (url.pathname === "/echo") return new Response(`seen ${request.url}`)
        return Response.json({ id: "1", status: "paid", items: [] })
      },
    })
    try {
      const host = `127.0.0.1:${server.port}`
      const auth = Toolbox.AuthScheme.parse({
        id: "orders_key",
        type: "apiKey",
        in: "query",
        name: "api_key",
        hosts: [host],
        scheme: "http",
      })
      const operations = [
        operation({}),
        operation({
          name: "echo",
          path: "/echo",
          parameters: { type: "object", additionalProperties: false, properties: {} },
          fixed: { query: {} },
          response: { maxBytes: 2000 },
        }),
        operation({
          name: "away",
          path: "/away",
          parameters: { type: "object", additionalProperties: false, properties: {} },
          fixed: { query: {} },
          response: { maxBytes: 2000 },
        }),
      ]
      const authTools = compile(`http://${host}`, operations, { credentials: [] }, "auth", {
        auth: [auth],
        resolveAuth: (scheme) => (scheme.id === "orders_key" ? queryKey : ""),
      })
      const outcome = await call(authTools, "auth_get_order", { id: "1" })
      expect(outcome.isError).toBe(false)
      expect(seen[0]?.query).toBe(queryKey)

      const echo = await call(authTools, "auth_echo", {})
      expect(echo.isError).toBe(false)
      expect(echo.output).toContain("***")
      expect(echo.output).not.toContain(queryKey)
      expect(echo.output).not.toContain(encodeURIComponent(queryKey))

      const away = await call(authTools, "auth_away", {})
      expect(away.isError).toBe(true)
      expect(away.output).toContain("***")
      expect(away.output).not.toContain(queryKey)
      expect(away.output).not.toContain(encodeURIComponent(queryKey))

      const source = api(`http://${host}`, [operations[0]!], { credentials: [] })
      const preview = HttpOperation.preview(
        { prefix: "auth", source, operation: operations[0]!, auth: [auth], knownSecrets: [queryKey] },
        { id: "1" },
      )
      expect(preview.url).toContain("api_key=${secret:orders_key}")
      expect(preview.url).not.toContain(queryKey)
      expect(preview.url).not.toContain(encodeURIComponent(queryKey))
    } finally {
      server.stop(true)
    }
  })

  test("injects apiKey header, bearer and basic auth, guards host binding before resolving and shows placeholders in preview", async () => {
    const seen: { authorization: string | null; apiKey: string | null }[] = []
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request) {
        const authorization = request.headers.get("authorization")
        const apiKey = request.headers.get("x-api-key")
        seen.push({ authorization, apiKey })
        return new Response(`auth=${authorization} key=${apiKey}`)
      },
    })
    try {
      const host = `127.0.0.1:${server.port}`
      const echo = operation({
        name: "echo",
        path: "/echo",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
        response: { maxBytes: 2000 },
      })
      const headerKey = Toolbox.AuthScheme.parse({
        id: "orders_header",
        type: "apiKey",
        name: "X-Api-Key",
        hosts: [host],
        scheme: "http",
      })
      const headerTools = compile(`http://${host}`, [echo], { credentials: [] }, "header", {
        auth: [headerKey],
        resolveAuth: () => "header-key",
      })
      const headerOutcome = await call(headerTools, "header_echo", {})
      expect(headerOutcome.isError).toBe(false)
      expect(seen[0]?.apiKey).toBe("header-key")
      expect(headerOutcome.output).toContain("***")
      expect(headerOutcome.output).not.toContain("header-key")

      const bearer = Toolbox.AuthScheme.parse({
        id: "orders_bearer",
        type: "bearer",
        hosts: [host],
        scheme: "http",
      })
      const bearerTools = compile(`http://${host}`, [echo], { credentials: [] }, "bearer", {
        auth: [bearer],
        resolveAuth: (scheme) => (scheme.id === "orders_bearer" ? "bearer-token" : ""),
      })
      const bearerOutcome = await call(bearerTools, "bearer_echo", {})
      expect(bearerOutcome.isError).toBe(false)
      expect(seen[1]?.authorization).toBe("Bearer bearer-token")
      expect(bearerOutcome.output).toContain("***")
      expect(bearerOutcome.output).not.toContain("bearer-token")

      const basicSecret = "ada:correct horse"
      const basic = Toolbox.AuthScheme.parse({
        id: "orders_basic",
        type: "basic",
        hosts: [host],
        scheme: "http",
      })
      const basicTools = compile(`http://${host}`, [echo], { credentials: [] }, "basic", {
        auth: [basic],
        resolveAuth: () => basicSecret,
      })
      const basicOutcome = await call(basicTools, "basic_echo", {})
      const encoded = Buffer.from(basicSecret, "utf8").toString("base64")
      expect(basicOutcome.isError).toBe(false)
      expect(seen[2]?.authorization).toBe(`Basic ${encoded}`)
      expect(basicOutcome.output).toContain("***")
      expect(basicOutcome.output).not.toContain(encoded)
      expect(basicOutcome.output).not.toContain(basicSecret)

      const source = api(`http://${host}`, [echo], { credentials: [] })
      const headerPreview = HttpOperation.preview({ prefix: "header", source, operation: echo, auth: [headerKey] }, {})
      expect(headerPreview.headers["X-Api-Key"]).toBe("${secret:orders_header}")
      const bearerPreview = HttpOperation.preview({ prefix: "bearer", source, operation: echo, auth: [bearer] }, {})
      expect(bearerPreview.headers.Authorization).toBe("Bearer ${secret:orders_bearer}")
      const basicPreview = HttpOperation.preview({ prefix: "basic", source, operation: echo, auth: [basic] }, {})
      expect(basicPreview.headers.Authorization).toBe("Basic ${secret:orders_basic}")

      let resolved = 0
      const resolver = () => {
        resolved++
        return "never"
      }
      const wrongHost = Toolbox.AuthScheme.parse({
        id: "wrong_host",
        type: "apiKey",
        name: "X-Api-Key",
        hosts: ["other.example"],
        scheme: "http",
      })
      const wrongHostTools = compile(`http://${host}`, [echo], { credentials: [] }, "wronghost", {
        auth: [wrongHost],
        resolveAuth: resolver,
      })
      const hostOutcome = await call(wrongHostTools, "wronghost_echo", {})
      expect(hostOutcome.isError).toBe(true)
      expect(hostOutcome.output).toContain("bound to another host")
      const wrongScheme = Toolbox.AuthScheme.parse({
        id: "wrong_scheme",
        type: "bearer",
        hosts: [host],
        scheme: "https",
      })
      const wrongSchemeTools = compile(`http://${host}`, [echo], { credentials: [] }, "wrongscheme", {
        auth: [wrongScheme],
        resolveAuth: resolver,
      })
      const schemeOutcome = await call(wrongSchemeTools, "wrongscheme_echo", {})
      expect(schemeOutcome.isError).toBe(true)
      expect(schemeOutcome.output).toContain("bound to another scheme")
      const wrongPort = Toolbox.AuthScheme.parse({
        id: "wrong_port",
        type: "apiKey",
        name: "X-Api-Key",
        hosts: ["127.0.0.1"],
        scheme: "http",
      })
      const wrongPortTools = compile(`http://${host}`, [echo], { credentials: [] }, "wrongport", {
        auth: [wrongPort],
        resolveAuth: resolver,
      })
      const portOutcome = await call(wrongPortTools, "wrongport_echo", {})
      expect(portOutcome.isError).toBe(true)
      expect(portOutcome.output).toContain("bound to another host")
      expect(resolved).toBe(0)
      expect(seen).toHaveLength(3)
    } finally {
      server.stop(true)
    }
  })

  test("enforces timeout, request size, response size, retry and rate limits", async () => {
    const ctx = serve()
    try {
      const slow = operation({
        name: "slow",
        path: "/slow",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
        response: { maxBytes: 2000 },
      })
      const big = operation({
        name: "big",
        path: "/big",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
        response: { maxBytes: 20 },
      })
      const post = operation({
        name: "post",
        method: "POST",
        path: "/orders",
        parameters: {
          type: "object",
          additionalProperties: false,
          required: ["title"],
          properties: { title: { type: "string" } },
        },
        fixed: { query: {} },
        response: { select: ["id"], maxBytes: 2000 },
        risk: "write",
      })
      const limits = { timeoutMs: 1000, maxRequestBytes: 30, maxResponseBytes: 2000, retries: 0, rateLimitPerMinute: 0 }
      // Only the timeout case gets a short timeout: on a loaded machine it would fire before the size limits do.
      const hasty = compile(ctx.url, [slow], { limits: { ...limits, timeoutMs: 40 } })
      const tools = compile(ctx.url, [big, post], { limits })
      const timed = await call(hasty, "orders_slow", {})
      expect(timed.isError).toBe(true)
      expect(timed.output).toContain("timed out")
      const tooBig = await call(tools, "orders_big", {})
      expect(tooBig.isError).toBe(true)
      expect(tooBig.output).toContain("exceeded")
      const tooLarge = await call(tools, "orders_post", { title: "x".repeat(100) })
      expect(tooLarge.isError).toBe(true)
      expect(tooLarge.output).toContain("larger than")

      const flaky = operation({
        name: "flaky",
        path: "/flaky",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
        response: { select: ["ok"], maxBytes: 2000 },
      })
      const retryTools = compile(
        ctx.url,
        [flaky],
        {
          limits: {
            timeoutMs: 1000,
            maxRequestBytes: 4096,
            maxResponseBytes: 2000,
            maxRedirects: 3,
            retries: 2,
            rateLimitPerMinute: 0,
          },
        },
        "retry",
      )
      const retried = await call(retryTools, "retry_flaky", {})
      expect(retried.isError).toBe(false)
      expect(JSON.parse(retried.output)).toEqual({ ok: true })
      expect(ctx.seen.filter((entry) => entry.url.endsWith("/flaky"))).toHaveLength(3)

      const limited = operation({
        name: "limited",
        path: "/orders/1",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
        response: { select: ["id"], maxBytes: 2000 },
      })
      const rateTools = compile(
        ctx.url,
        [limited],
        {
          limits: {
            timeoutMs: 1000,
            maxRequestBytes: 4096,
            maxResponseBytes: 2000,
            maxRedirects: 3,
            retries: 0,
            rateLimitPerMinute: 1,
          },
        },
        "rate",
      )
      expect((await call(rateTools, "rate_limited", {})).isError).toBe(false)
      const rateLimited = await call(rateTools, "rate_limited", {})
      expect(rateLimited.isError).toBe(true)
      expect(rateLimited.output).toContain("Rate limit")
    } finally {
      ctx.server.stop(true)
    }
  })

  test("pins hostname connections through the validated lookup path", async () => {
    const ctx = serve()
    try {
      const host = "localhost"
      const baseUrl = `http://${host}:${ctx.server.port}`
      const source = api(baseUrl, [operation({})], {
        credentials: [{ secret: "ORDERS_TOKEN", header: "Authorization", prefix: "Bearer ", host, scheme: "http" }],
      })
      const tools = HttpOperation.tools({
        prefix: "pinned",
        source,
        resolveSecret: () => token,
        approvedInternalHosts: [host],
      })
      const outcome = await call(tools, "pinned_get_order", { id: "42" })
      expect(outcome).toEqual({
        output: JSON.stringify({ id: "42", status: "paid", items: [{ sku: "a" }] }),
        isError: false,
      })
      expect(ctx.seen.at(-1)?.url).toContain(`localhost:${ctx.server.port}/orders/42`)
      expect(ctx.seen.at(-1)?.headers["user-agent"]).toBe("YellowDuck")
    } finally {
      ctx.server.stop(true)
    }
  })

  test("redacts every known secret from selected fields, unbound values, previews and error text", async () => {
    const ctx = serve()
    try {
      const knownSecrets = [token, otherSecret]
      const field = operation({
        name: "field",
        path: "/field-secret",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
        response: { select: ["id", "token", "other"], maxBytes: 2000 },
      })
      const status = operation({
        name: "status",
        path: "/status-secret",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
        response: { maxBytes: 2000 },
      })
      const redirect = operation({
        name: "redirect",
        path: "/redirect-secret",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
        response: { maxBytes: 2000 },
      })
      const tools = compile(ctx.url, [field, status, redirect], {}, "redact", { knownSecrets })
      const selected = await call(tools, "redact_field", {})
      expect(selected.isError).toBe(false)
      expect(selected.output).toContain("***")
      expect(selected.output).not.toContain(token)
      expect(selected.output).not.toContain(otherSecret)
      const custom = createServer((_request, response) => {
        response.writeHead(400, `bad ${token}`)
        response.end("no")
      })
      await new Promise<void>((resolve) => custom.listen(0, "127.0.0.1", resolve))
      try {
        const address = custom.address()
        if (!address || typeof address === "string") throw new Error("expected a port")
        const statusTools = compile(`http://127.0.0.1:${address.port}`, [status], {}, "redactstatus", { knownSecrets })
        const failedStatus = await call(statusTools, "redactstatus_status", {})
        expect(failedStatus.isError).toBe(true)
        expect(failedStatus.output).toContain("***")
        expect(failedStatus.output).not.toContain(token)
      } finally {
        await new Promise<void>((resolve) => custom.close(() => resolve()))
      }
      const failedRedirect = await call(tools, "redact_redirect", {})
      expect(failedRedirect.isError).toBe(true)
      expect(failedRedirect.output).toContain("***")
      expect(failedRedirect.output).not.toContain(token)

      const secretHost = `${token}.localhost`
      const drop = createServer((request) => request.socket.destroy())
      await new Promise<void>((resolve) => drop.listen(0, "127.0.0.1", resolve))
      try {
        const address = drop.address()
        if (!address || typeof address === "string") throw new Error("expected a port")
        const failure = compile(
          `http://${secretHost}:${address.port}`,
          [operation({ path: "/", parameters: { type: "object", additionalProperties: false, properties: {} } })],
          {
            credentials: [
              { secret: "ORDERS_TOKEN", header: "Authorization", prefix: "Bearer ", host: secretHost, scheme: "http" },
            ],
          },
          "failure",
          { approvedInternalHosts: [secretHost], knownSecrets },
        )
        const failedRequest = await call(failure, "failure_get_order", {})
        expect(failedRequest.isError).toBe(true)
        expect(failedRequest.output).toContain("***")
        expect(failedRequest.output).not.toContain(token)
      } finally {
        await new Promise<void>((resolve) => drop.close(() => resolve()))
      }

      const write = operation({
        name: "write",
        method: "POST",
        path: "/orders",
        parameters: {
          type: "object",
          additionalProperties: false,
          required: ["title"],
          properties: { title: { type: "string" } },
        },
        fixed: { query: {} },
        response: { select: ["id"], maxBytes: 2000 },
        risk: "write",
      })
      const source = api(ctx.url, [write])
      const preview = HttpOperation.preview(
        { prefix: "preview", source, operation: write, knownSecrets },
        { title: otherSecret },
      )
      expect(preview.body).toEqual({ title: "***" })
      expect(JSON.stringify(preview)).not.toContain(otherSecret)
    } finally {
      ctx.server.stop(true)
    }
  })

  test("selected fields require a JSON object; non-2xx and non-json responses are tool errors", async () => {
    const ctx = serve()
    try {
      const html = operation({
        name: "html",
        path: "/html",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
        response: { select: ["id"], maxBytes: 2000 },
      })
      const missing = operation({
        name: "missing",
        path: "/missing",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
        response: { maxBytes: 2000 },
      })
      const tools = compile(ctx.url, [html, missing])
      expect((await call(tools, "orders_html", {})).output).toContain("not JSON")
      expect((await call(tools, "orders_missing", {})).output).toContain("404")
    } finally {
      ctx.server.stop(true)
    }
  })

  test("returns structured responses and replays a recorded response without sending a request", async () => {
    const ctx = serve()
    try {
      const source = api(ctx.url, [
        operation({
          name: "field",
          path: "/field-secret",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["id"],
            properties: { id: { type: "string" } },
          },
          fixed: { query: {} },
          response: { select: ["id", "token"], maxBytes: 2000 },
        }),
      ])
      const options = {
        prefix: "orders",
        source,
        operation: source.operations[0]!,
        resolveSecret: () => token,
        approvedInternalHosts: ["127.0.0.1"],
        knownSecrets: [token, otherSecret],
      }
      const live = await HttpOperation.call(options, { id: "42" })
      expect(live.status).toBe(200)
      expect(live.failureKind).toBeUndefined()
      expect(JSON.parse(live.output)).toEqual({ id: "1", token: "***" })
      expect(live.body).not.toContain(token)
      expect(live.body).not.toContain(otherSecret)
      expect(live.request).toMatchObject({
        method: "GET",
        url: `${ctx.url}/field-secret?id=42`,
        headers: { Authorization: "Bearer ${secret:ORDERS_TOKEN}" },
      })
      expect(ctx.seen).toHaveLength(1)

      const replayed = await HttpOperation.call(
        options,
        { id: "42" },
        {
          status: 200,
          body: JSON.stringify({ id: "42", token, other: otherSecret, hidden: true }),
        },
      )
      expect(replayed.status).toBe(200)
      expect(replayed.failureKind).toBeUndefined()
      expect(ctx.seen).toHaveLength(1)
      expect(JSON.parse(replayed.output)).toEqual({ id: "42", token: "***" })
      expect(replayed.body).not.toContain(token)
      expect(replayed.body).not.toContain(otherSecret)
      expect(replayed.body).toContain('"token":"***"')
      expect(replayed.request).toEqual(live.request)

      const missing = await HttpOperation.call(
        options,
        { id: "42" },
        { status: 404, body: JSON.stringify({ id: "missing" }) },
      )
      expect(missing.status).toBe(404)
      expect(missing.failureKind).toBe("http")
      expect(missing.error).toContain("404")
      expect(missing.body).toBe("")
      expect(missing.output).toBe("")
      expect(ctx.seen).toHaveLength(1)

      const missingEmpty = await HttpOperation.call(options, { id: "42" }, { status: 404, body: "" })
      expect(missingEmpty.status).toBe(404)
      expect(missingEmpty.failureKind).toBe("http")
      expect(missingEmpty.error).toContain("404")
      expect(missingEmpty.body).toBe("")
      expect(missingEmpty.output).toBe("")
      expect(ctx.seen).toHaveLength(1)

      const missingSource = api(ctx.url, [
        operation({
          name: "missing",
          path: "/missing",
          parameters: { type: "object", additionalProperties: false, properties: {} },
          fixed: { query: {} },
          response: { maxBytes: 2000 },
        }),
      ])
      const liveMissing = await HttpOperation.call(
        {
          ...options,
          source: missingSource,
          operation: missingSource.operations[0]!,
        },
        {},
      )
      expect(liveMissing.status).toBe(404)
      expect(liveMissing.failureKind).toBe("http")
      expect(liveMissing.error).toContain("404")
      expect(ctx.seen).toHaveLength(2)
    } finally {
      ctx.server.stop(true)
    }
  })

  test("redacts JSON-escaped and syntax-character secrets by value in live and replayed bodies", async () => {
    const ctx = serve()
    try {
      const source = api(ctx.url, [
        operation({
          name: "escape",
          path: "/escape-secret",
          parameters: { type: "object", additionalProperties: false, properties: {} },
          fixed: { query: {} },
          response: { select: ["id", "echo", "nested", "syntax"], maxBytes: 2000 },
        }),
      ])
      const knownSecrets = [quotedSecret, syntaxSecret]
      const options = {
        prefix: "orders",
        source,
        operation: source.operations[0]!,
        resolveSecret: () => token,
        approvedInternalHosts: ["127.0.0.1"],
        knownSecrets,
      }
      const escaped = JSON.stringify(quotedSecret).slice(1, -1)
      const live = await HttpOperation.call(options, {})
      expect(live.status).toBe(200)
      expect(live.failureKind).toBeUndefined()
      expect(JSON.parse(live.body)).toEqual({
        id: "1",
        echo: "***",
        nested: { value: "x***y" },
        syntax: "***",
      })
      expect(live.body).not.toContain(escaped)
      expect(JSON.parse(live.output)).toEqual({
        id: "1",
        echo: "***",
        nested: { value: "x***y" },
        syntax: "***",
      })
      expect(live.output).not.toContain(escaped)

      const replayed = await HttpOperation.call(
        options,
        {},
        {
          status: 200,
          body: JSON.stringify({
            id: "1",
            echo: quotedSecret,
            nested: { value: `x${quotedSecret}y` },
            syntax: syntaxSecret,
          }),
        },
      )
      expect(replayed.failureKind).toBeUndefined()
      expect(JSON.parse(replayed.body)).toEqual({
        id: "1",
        echo: "***",
        nested: { value: "x***y" },
        syntax: "***",
      })
      expect(replayed.body).not.toContain(escaped)
      expect(JSON.parse(replayed.output)).toEqual({
        id: "1",
        echo: "***",
        nested: { value: "x***y" },
        syntax: "***",
      })
    } finally {
      ctx.server.stop(true)
    }
  })

  test("validates a response value against an output schema", () => {
    const schema = {
      type: "object",
      additionalProperties: false,
      required: ["id", "status"],
      properties: {
        id: { type: "string" },
        status: { type: "string" },
        items: { type: "array", items: { type: "object", additionalProperties: false, properties: {} } },
      },
    }
    expect(HttpOperation.validateOutput(schema, { id: "1", status: "paid", items: [] })).toEqual([])
    const missing = HttpOperation.validateOutput(schema, { id: "1" })
    expect(missing).toHaveLength(1)
    expect(missing[0]).toContain("status")
    const wrong = HttpOperation.validateOutput(schema, { id: 1, status: "paid" })
    expect(wrong).toHaveLength(1)
    expect(wrong[0]).toContain("id")
  })

  test("maps explicit bind targets for path, query styles, headers, form and body pointers", async () => {
    const ctx = serve()
    try {
      const query = operation({
        name: "bound_query",
        path: "/echo/{id}",
        parameters: {
          type: "object",
          additionalProperties: false,
          required: ["id"],
          properties: {
            id: { type: "string" },
            tags: { type: "array", items: { type: "string" } },
            filters: {
              type: "object",
              additionalProperties: false,
              required: ["state"],
              properties: { state: { type: "string" } },
            },
            note: { type: "string" },
          },
        },
        bind: {
          id: "path",
          tags: { in: "query", style: "form", explode: false },
          filters: { in: "query", style: "deepObject" },
          note: { in: "header", name: "X-Order-Note" },
        },
        fixed: { query: {} },
        response: { maxBytes: 2000 },
        risk: "read",
      })
      const form = operation({
        name: "bound_form",
        method: "POST",
        path: "/echo",
        parameters: {
          type: "object",
          additionalProperties: false,
          properties: {
            note: { type: "string" },
            tags: { type: "array", items: { type: "string" } },
          },
        },
        bind: {
          note: { in: "form", style: "form", explode: true },
          tags: { in: "form", style: "form", explode: false },
        },
        fixed: { query: {} },
        response: { select: ["method"], maxBytes: 2000 },
        risk: "write",
      })
      const pointer = operation({
        name: "bound_pointer",
        method: "POST",
        path: "/echo",
        parameters: {
          type: "object",
          additionalProperties: false,
          required: ["title", "quantity"],
          properties: {
            title: { type: "string" },
            quantity: { type: "integer" },
          },
        },
        bind: {
          title: { in: "body", pointer: "/order/title" },
          quantity: { in: "body", pointer: "/order/quantity" },
        },
        fixed: { query: {} },
        response: { select: ["method"], maxBytes: 2000 },
        risk: "write",
      })
      const tools = compile(ctx.url, [query, form, pointer])
      const queried = await call(tools, "orders_bound_query", {
        id: "42",
        tags: ["a", "b"],
        filters: { state: "open" },
        note: "hello",
      })
      expect(queried.isError).toBe(false)
      const seenQuery = ctx.seen.at(-1)!
      expect(new URL(seenQuery.url).pathname).toBe("/echo/42")
      const params = new URL(seenQuery.url).searchParams
      expect(params.get("tags")).toBe("a,b")
      expect(params.get("filters[state]")).toBe("open")
      expect(seenQuery.headers["x-order-note"]).toBe("hello")
      expect(seenQuery.auth).toBe(`Bearer ${token}`)

      const formed = await call(tools, "orders_bound_form", { note: "hi there", tags: ["a", "b"] })
      expect(formed.isError).toBe(false)
      const seenForm = ctx.seen.at(-1)!
      expect(seenForm.headers["content-type"]).toBe("application/x-www-form-urlencoded")
      const formParams = new URLSearchParams(seenForm.body)
      expect(formParams.get("note")).toBe("hi there")
      expect(formParams.get("tags")).toBe("a,b")

      const placed = await call(tools, "orders_bound_pointer", { title: "Book", quantity: 2 })
      expect(placed.isError).toBe(false)
      const seenPointer = ctx.seen.at(-1)!
      expect(seenPointer.headers["content-type"]).toBe("application/json")
      expect(JSON.parse(seenPointer.body)).toEqual({ order: { title: "Book", quantity: 2 } })
    } finally {
      ctx.server.stop(true)
    }
  })

  test("refuses header binds for reserved and credential headers", async () => {
    const ctx = serve()
    try {
      const reserved = operation({
        name: "reserved_header",
        path: "/echo",
        parameters: {
          type: "object",
          additionalProperties: false,
          properties: { host: { type: "string" } },
        },
        bind: { host: { in: "header", name: "Host" } },
        fixed: { query: {} },
        response: { maxBytes: 2000 },
      })
      const credential = operation({
        name: "credential_header",
        path: "/echo",
        parameters: {
          type: "object",
          additionalProperties: false,
          properties: { authorization: { type: "string" } },
        },
        bind: { authorization: { in: "header", name: "Authorization" } },
        fixed: { query: {} },
        response: { maxBytes: 2000 },
      })
      const source = api(ctx.url, [reserved, credential])
      const errors = HttpOperation.validateSpec(
        Toolbox.Spec.parse({
          name: "orders",
          description: "",
          category: "common",
          prefix: "orders",
          enabled: true,
          sources: [source],
        }),
      )
      expect(errors.map((error) => error.path.join("."))).toEqual(
        expect.arrayContaining([
          "sources.0.operations.0.bind.host.name",
          "sources.0.operations.1.bind.authorization.name",
        ]),
      )
      const tools = compile(ctx.url, [reserved, credential])
      const refusedReserved = await call(tools, "orders_reserved_header", { host: "evil.example" })
      expect(refusedReserved.isError).toBe(true)
      expect(refusedReserved.output).toContain("controlled by the client")
      const refusedCredential = await call(tools, "orders_credential_header", { authorization: "other" })
      expect(refusedCredential.isError).toBe(true)
      expect(refusedCredential.output).toContain("bound to a credential")
      expect(ctx.seen).toEqual([])
    } finally {
      ctx.server.stop(true)
    }
  })

  test("selects nested output paths with array wildcards", async () => {
    const ctx = serve()
    try {
      const nested = operation({
        name: "nested",
        path: "/orders/42",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
        response: { maxBytes: 2000 },
        output: { select: ["id", "items[*].sku"] },
      })
      const tools = compile(ctx.url, [nested])
      const outcome = await call(tools, "orders_nested", {})
      expect(outcome.isError).toBe(false)
      expect(JSON.parse(outcome.output)).toEqual({ id: "42", items: [{ sku: "a" }] })
    } finally {
      ctx.server.stop(true)
    }
  })

  test("rejects prototype-sensitive body pointers without polluting Object.prototype", async () => {
    const ctx = serve()
    try {
      const pointers = ["/__proto__/polluted", "/constructor/prototype/polluted", "/prototype/polluted"]
      const operations = pointers.map((pointer, index) =>
        operation({
          name: `bad_pointer_${index}`,
          method: "POST",
          path: "/echo",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["value"],
            properties: { value: { type: "string" } },
          },
          bind: { value: { in: "body", pointer } },
          fixed: { query: {} },
          response: { maxBytes: 2000 },
          risk: "write",
        }),
      )
      const tools = compile(ctx.url, operations, { credentials: [] })
      for (const index of operations.keys()) {
        const outcome = await call(tools, `orders_bad_pointer_${index}`, { value: "x" })
        expect(outcome.isError).toBe(true)
        expect(outcome.output).toContain("prototype property")
      }
      expect(Object.hasOwn(Object.prototype, "polluted")).toBe(false)
      expect(({} as Record<string, unknown>).polluted).toBeUndefined()
      expect(ctx.seen).toEqual([])
    } finally {
      ctx.server.stop(true)
    }
  })

  test("keeps legacy response.select keys with dots or brackets literal", async () => {
    const ctx = serve()
    try {
      const dotted = operation({
        name: "dotted",
        path: "/dotted",
        parameters: { type: "object", additionalProperties: false, properties: {} },
        fixed: { query: {} },
        response: { select: ["@odata.context", "a.b", "a[b]"], maxBytes: 2000 },
      })
      const tools = compile(ctx.url, [dotted])
      const outcome = await call(tools, "orders_dotted", {})
      expect(outcome.isError).toBe(false)
      expect(JSON.parse(outcome.output)).toEqual({
        "@odata.context": "ctx",
        "a.b": "dotted",
        "a[b]": "bracket",
      })
    } finally {
      ctx.server.stop(true)
    }
  })

  test("retries idempotent non-GET operations but not ordinary writes", async () => {
    const ctx = serve()
    try {
      const idempotent = operation({
        name: "idempotent_write",
        method: "POST",
        path: "/flaky-write-idempotent",
        parameters: {
          type: "object",
          additionalProperties: false,
          properties: { value: { type: "string" } },
        },
        fixed: { query: {} },
        response: { select: ["ok"], maxBytes: 2000 },
        risk: "write",
        idempotent: true,
      })
      const plain = operation({
        name: "plain_write",
        method: "POST",
        path: "/flaky-write-plain",
        parameters: {
          type: "object",
          additionalProperties: false,
          properties: { value: { type: "string" } },
        },
        fixed: { query: {} },
        response: { select: ["ok"], maxBytes: 2000 },
        risk: "write",
      })
      const tools = compile(ctx.url, [idempotent, plain], {
        limits: {
          timeoutMs: 1000,
          maxRequestBytes: 4096,
          maxResponseBytes: 2000,
          maxRedirects: 3,
          retries: 2,
          rateLimitPerMinute: 0,
        },
        credentials: [],
      })
      const retried = await call(tools, "orders_idempotent_write", { value: "a" })
      expect(retried.isError).toBe(false)
      expect(JSON.parse(retried.output)).toEqual({ ok: true })
      expect(ctx.seen.filter((entry) => new URL(entry.url).pathname === "/flaky-write-idempotent")).toHaveLength(3)
      const failed = await call(tools, "orders_plain_write", { value: "a" })
      expect(failed.isError).toBe(true)
      expect(ctx.seen.filter((entry) => new URL(entry.url).pathname === "/flaky-write-plain")).toHaveLength(1)
    } finally {
      ctx.server.stop(true)
    }
  })

  test("labels operations untrusted unless the operation marks itself trusted", () => {
    expect(Toolbox.HttpOperation.parse(operation({})).trust).toBe("untrusted")
    expect(compile("https://api.example.com", [operation({})])[0]?.trust).toBe("untrusted")
    expect(compile("https://api.example.com", [operation({ trust: "trusted" })])[0]?.trust).toBe("trusted")
  })
})

describe("HttpOperation.validateSpec", () => {
  const base = () => ({
    name: "orders",
    description: "",
    category: "common",
    prefix: "orders",
    enabled: true,
    auth: [] as Toolbox.AuthScheme[] | undefined,
    sources: [
      api("https://api.example.com", [operation({})], {
        credentials: [
          {
            secret: "TOKEN",
            header: "Authorization",
            prefix: "Bearer ",
            host: "api.example.com",
            scheme: "https" as const,
          },
        ],
        limits: undefined,
      }),
    ],
  })

  test("rejects a non-strict parameter schema and missing path placeholders", () => {
    const spec = base()
    spec.sources[0] = {
      ...spec.sources[0]!,
      operations: [
        operation({
          name: "bad",
          path: "/items/{missing}",
          parameters: { type: "object", additionalProperties: true, properties: {} },
          risk: "write",
          method: "POST",
        }),
      ],
    }
    const errors = HttpOperation.validateSpec(spec as never)
    expect(errors.map((error) => error.path.join("."))).toEqual(
      expect.arrayContaining(["sources.0.operations.0.path", "sources.0.operations.0.parameters.additionalProperties"]),
    )
  })

  test("rejects every unsupported schema keyword at the exact path", () => {
    const spec = base()
    spec.sources[0] = {
      ...spec.sources[0]!,
      operations: [
        operation({
          name: "strict",
          path: "/items/{id}",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["id", "tags"],
            properties: {
              id: { type: "string", pattern: "^[0-9]+$", minLength: 1, format: "uuid" },
              tags: { type: "array", minItems: 1, items: { type: "string", maxLength: 10 } },
            },
          },
        }),
      ],
    }
    const errors = HttpOperation.validateSpec(spec as never)
    const paths = errors.map((error) => error.path.join("."))
    expect(paths).toEqual(
      expect.arrayContaining([
        "sources.0.operations.0.parameters.properties.id.pattern",
        "sources.0.operations.0.parameters.properties.id.minLength",
        "sources.0.operations.0.parameters.properties.id.format",
        "sources.0.operations.0.parameters.properties.tags.minItems",
        "sources.0.operations.0.parameters.properties.tags.items.maxLength",
      ]),
    )
  })

  test("rejects encoded or raw path traversal and non-simple path parameter types", () => {
    for (const path of ["/items/%2e%2e", "/items/%252e%252e", "/items/../x", "/items/a\\b"]) {
      const spec = base()
      spec.sources[0] = {
        ...spec.sources[0]!,
        operations: [
          operation({
            name: "traversal",
            path,
            parameters: {
              type: "object",
              additionalProperties: false,
              required: ["id"],
              properties: { id: { type: "string" } },
            },
          }),
        ],
      }
      expect(HttpOperation.validateSpec(spec as never).map((error) => error.path.join("."))).toContain(
        "sources.0.operations.0.path",
      )
    }
    const spec = base()
    spec.sources[0] = {
      ...spec.sources[0]!,
      operations: [
        operation({
          name: "bad-type",
          path: "/items/{id}",
          parameters: {
            type: "object",
            additionalProperties: false,
            required: ["id"],
            properties: { id: { type: "object", additionalProperties: false, properties: {} } },
          },
        }),
      ],
    }
    expect(HttpOperation.validateSpec(spec as never)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: ["sources", 0, "operations", 0, "parameters", "properties", "id", "type"],
        }),
      ]),
    )
  })

  test("rejects an unsupported method/risk pairing and duplicate names", () => {
    const spec = base()
    spec.sources[0] = {
      ...spec.sources[0]!,
      operations: [operation({ name: "same", method: "POST", risk: "read" }), operation({ name: "same" })],
    }
    const errors = HttpOperation.validateSpec(spec as never)
    expect(errors.map((error) => error.path.join("."))).toEqual(
      expect.arrayContaining(["sources.0.operations.0.risk", "sources.0.operations.1.name"]),
    )
  })

  test("validates auth scheme bindings and auth query collisions", () => {
    const spec = base()
    spec.sources[0] = { ...spec.sources[0]!, credentials: [] }
    spec.auth = [
      Toolbox.AuthScheme.parse({
        id: "bad_host",
        type: "apiKey",
        in: "query",
        name: "note",
        hosts: ["other.example"],
        scheme: "http",
      }),
      Toolbox.AuthScheme.parse({
        id: "fixed_query",
        type: "apiKey",
        in: "query",
        name: "expand",
        hosts: ["api.example.com"],
        scheme: "https",
      }),
      Toolbox.AuthScheme.parse({ id: "bearer", type: "bearer", hosts: ["api.example.com"], scheme: "https" }),
      Toolbox.AuthScheme.parse({ id: "basic", type: "basic", hosts: ["api.example.com"], scheme: "https" }),
      Toolbox.AuthScheme.parse({
        id: "reserved_header",
        type: "apiKey",
        in: "header",
        name: "Host",
        hosts: ["api.example.com"],
        scheme: "https",
      }),
    ]
    const errors = HttpOperation.validateSpec(spec as never)
    const paths = errors.map((error) => error.path.join("."))
    expect(paths).toEqual(
      expect.arrayContaining([
        "auth.0.hosts",
        "auth.0.scheme",
        "sources.0.operations.0.parameters.properties.note",
        "sources.0.operations.0.fixed.query.expand",
        "auth.3.type",
        "auth.4.name",
      ]),
    )
  })

  test("validates saved test cases: known operation and usable assertions", () => {
    const spec = base()
    spec.sources[0] = { ...spec.sources[0]!, operations: [operation({})] }
    const valid = HttpOperation.validateSpec({
      ...spec,
      tests: [
        { operation: "get_order", arguments: { id: "1" }, assertions: [{ status: "2xx" }] },
        { operation: "get_order", arguments: { id: "1" }, assertions: [{ matchesOutputSchema: true }] },
        { operation: "get_order", arguments: { id: "1" }, assertions: [{ path: "$.id", equals: "1" }] },
        { operation: "get_order", arguments: { id: "1" }, assertions: [{ path: "$.id", exists: true }] },
      ],
    } as never)
    expect(valid).toEqual([])

    const invalid = HttpOperation.validateSpec({
      ...spec,
      tests: [
        { operation: "missing_op", arguments: {}, assertions: [] },
        {
          operation: "get_order",
          arguments: { id: "1" },
          assertions: [{ path: "$.id" }, {}, { path: "$.id", equals: "1", exists: true }],
        },
      ],
    } as never)
    const paths = invalid.map((error) => error.path.join("."))
    expect(paths).toEqual(
      expect.arrayContaining([
        "tests.0.operation",
        "tests.1.assertions.0.path",
        "tests.1.assertions.1",
        "tests.1.assertions.2",
      ]),
    )
    expect(invalid.find((error) => error.path.join(".") === "tests.0.operation")?.message).toContain(
      "Unknown operation",
    )
  })
})

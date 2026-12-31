import { describe, expect, test } from "bun:test"

import { Toolbox } from "@xone/contracts/toolbox"

import { Composite } from "../src/composite"
import { HttpOperation } from "../src/http-operation"
import { call } from "./lib/project"

const token = "orders-secret-token"

function parameters(properties: Record<string, unknown>, required = Object.keys(properties)) {
  return { type: "object", additionalProperties: false, required, properties }
}

function api(baseUrl: string, operations: object[]) {
  return Toolbox.ApiSource.parse({
    type: "api",
    id: "travel",
    name: "Travel",
    baseUrl,
    credentials: [
      {
        secret: "ORDERS_TOKEN",
        header: "Authorization",
        prefix: "Bearer ",
        host: new URL(baseUrl).hostname,
        scheme: "http",
      },
    ],
    limits: { timeoutMs: 5_000, maxResponseBytes: 4_096, retries: 0, rateLimitPerMinute: 0 },
    operations,
  })
}

function serve() {
  const seen: { method: string; url: string; body: string }[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url)
      const body = request.method === "GET" ? "" : await request.text()
      seen.push({ method: request.method, url: request.url, body })
      if (url.pathname.startsWith("/bookings/")) {
        const id = decodeURIComponent(url.pathname.slice("/bookings/".length))
        if (id === "bad")
          return Response.json({ status: "CANCELLED", itinerary: { origin: "BKK", destination: "CNX" } })
        return Response.json({
          status: "CONFIRMED",
          itinerary: { origin: "BKK", destination: "CNX" },
          token,
        })
      }
      if (url.pathname === "/search") {
        const offer = url.searchParams.get("origin")
        if (offer === "EMPTY") return Response.json({ offers: [] })
        return Response.json({ offers: [{ fareId: "fare_9", price: 120 }] })
      }
      if (url.pathname === "/change" && request.method === "POST") {
        const parsed = JSON.parse(body) as { fare_id: string }
        return Response.json({ pnr: "PNR1", price: 120, fare: parsed.fare_id })
      }
      if (url.pathname === "/plain") return new Response("not-json")
      return new Response("missing", { status: 404 })
    },
  })
  return { server, seen, url: `http://127.0.0.1:${server.port}` }
}

function compile(baseUrl: string, composite: unknown) {
  const source = api(baseUrl, [
    {
      name: "get_booking",
      description: "Load one booking.",
      method: "GET",
      path: "/bookings/{booking_id}",
      parameters: parameters({ booking_id: { type: "string", description: "Booking ID" } }),
      risk: "read",
    },
    {
      name: "search_flights",
      description: "Search flights.",
      method: "GET",
      path: "/search",
      parameters: parameters({ origin: { type: "string", description: "Origin" } }),
      risk: "read",
    },
    {
      name: "change_booking",
      description: "Change a booking.",
      method: "POST",
      path: "/change",
      parameters: parameters({ fare_id: { type: "string", description: "Fare ID" } }),
      risk: "write",
    },
    {
      name: "plain",
      description: "Return a plain body.",
      method: "GET",
      path: "/plain",
      parameters: parameters({}),
      risk: "read",
    },
  ])
  const options = {
    prefix: "travel",
    source,
    resolveSecret: () => token,
    approvedInternalHosts: ["127.0.0.1"],
    knownSecrets: [token],
  }
  const tools = HttpOperation.tools(options)
  const bases: Composite.Base[] = tools.map((tool) => ({
    localName: tool.name.slice("travel_".length),
    tool,
    http: true,
  }))
  const parsed = Toolbox.Composite.parse(composite)
  const tool = Composite.create({
    prefix: "travel",
    composite: parsed,
    bases,
    sourceID: "travel",
    knownSecrets: [token],
    invoke: async (step, args, context) => {
      const operation = source.operations.find((entry) => entry.name === step.operation)
      if (!operation) return { output: "", error: `Unknown operation '${step.operation}'` }
      const result = await HttpOperation.call(
        { ...options, operation, signal: context.signal, idempotencyKey: `${context.idempotencyKey}:${step.id}` },
        args,
      )
      return {
        output: result.output,
        ...(result.status === undefined ? {} : { status: result.status }),
        ...(result.error === undefined ? {} : { error: result.error }),
        ...(result.unknown ? { unknown: true as const } : {}),
      }
    },
  })
  return { tool, source, bases, composite: parsed }
}

const rebook = {
  name: "rebook_flight",
  description: "Change an existing flight booking to the cheapest matching alternative.",
  parameters: parameters({ bookingID: { type: "string", description: "Existing booking identifier." } }),
  steps: [
    {
      id: "booking",
      operation: "get_booking",
      input: { booking_id: { input: "$.bookingID" } },
      successCriteria: [{ status: 200 }, { path: "$.status", equals: "CONFIRMED" }],
    },
    {
      id: "alternative",
      operation: "search_flights",
      input: { origin: { step: "booking", output: "$.itinerary.origin" } },
      successCriteria: [{ path: "$.offers[0].fareId", exists: true }],
    },
    {
      id: "change",
      operation: "change_booking",
      input: { fare_id: { step: "alternative", output: "$.offers[0].fareId" } },
      successCriteria: [{ status: "2xx" }],
    },
  ],
  output: {
    pnr: { step: "change", output: "$.pnr" },
    price: { step: "change", output: "$.price" },
  },
  outputSchema: parameters({
    pnr: { type: "string", description: "New booking reference." },
    price: { type: "number", description: "Total fare charged." },
  }),
}

describe("composite tools", () => {
  test("runs a two-step HTTP sequence and returns only the mapped output", async () => {
    const apiServer = serve()
    try {
      const { tool } = compile(apiServer.url, rebook)
      expect(tool.name).toBe("travel_rebook_flight")
      expect(tool.risk).toBe("write")
      expect(tool.trust).toBe("untrusted")
      expect(tool.effect).toBe("unsafe")
      const result = await call([tool], tool.name, { bookingID: "bk_1" })
      expect(result).toEqual({ output: JSON.stringify({ pnr: "PNR1", price: 120 }), isError: false })
      expect(apiServer.seen.map((entry) => new URL(entry.url).pathname)).toEqual([
        "/bookings/bk_1",
        "/search",
        "/change",
      ])
      expect(new URL(apiServer.seen[1]!.url).searchParams.get("origin")).toBe("BKK")
      expect(JSON.parse(apiServer.seen[2]!.body)).toEqual({ fare_id: "fare_9" })
    } finally {
      apiServer.server.stop(true)
    }
  })

  test("stops on a failed criterion and never returns secrets or later step output", async () => {
    const apiServer = serve()
    try {
      const { tool } = compile(apiServer.url, rebook)
      const result = await call([tool], tool.name, { bookingID: "bad" })
      expect(result.isError).toBe(true)
      expect(result.output).toContain("Step 'booking' (get_booking)")
      expect(result.output).toContain("CONFIRMED")
      expect(result.output).not.toContain(token)
      expect(apiServer.seen).toHaveLength(1)
    } finally {
      apiServer.server.stop(true)
    }
  })

  test("fails a missing path before the next step runs", async () => {
    const apiServer = serve()
    try {
      const { tool } = compile(apiServer.url, {
        ...rebook,
        steps: [
          rebook.steps[0],
          {
            ...rebook.steps[1],
            input: { origin: { step: "booking", output: "$.missing" } },
          },
        ],
        output: undefined,
        outputSchema: undefined,
      })
      const result = await call([tool], tool.name, { bookingID: "bk_1" })
      expect(result.isError).toBe(true)
      expect(result.output).toContain("$.missing")
      expect(apiServer.seen).toHaveLength(1)
    } finally {
      apiServer.server.stop(true)
    }
  })

  test("reads non-JSON output only as the whole value", async () => {
    const apiServer = serve()
    try {
      const whole = compile(apiServer.url, {
        name: "read_plain",
        description: "Return the plain body.",
        steps: [{ id: "plain", operation: "plain" }],
      })
      expect(await call([whole.tool], whole.tool.name, {})).toEqual({ output: "not-json", isError: false })
      const nested = compile(apiServer.url, {
        name: "read_plain_path",
        description: "Read a path from the plain body.",
        steps: [{ id: "plain", operation: "plain" }],
        output: { value: { step: "plain", output: "$.value" } },
      })
      const failed = await call([nested.tool], nested.tool.name, {})
      expect(failed.isError).toBe(true)
      expect(failed.output).toContain("not JSON")
    } finally {
      apiServer.server.stop(true)
    }
  })

  test("rejects unknown operations, forward references and composite steps", () => {
    const apiServer = serve()
    try {
      const { source, bases } = compile(apiServer.url, rebook)
      const spec = Toolbox.Spec.parse({
        name: "travel",
        prefix: "travel",
        sources: [source],
        composites: [
          {
            name: "broken",
            description: "A composite with invalid steps.",
            steps: [
              { id: "later", operation: "missing", input: { booking_id: { step: "booking" } } },
              { id: "booking", operation: "broken" },
            ],
          },
        ],
      })
      const errors = Composite.validate(spec, bases)
      expect(errors.map((error) => error.message).join(" ")).toContain("Unknown operation 'missing'")
      expect(errors.map((error) => error.message).join(" ")).toContain("cannot call composite")
    } finally {
      apiServer.server.stop(true)
    }
  })
})

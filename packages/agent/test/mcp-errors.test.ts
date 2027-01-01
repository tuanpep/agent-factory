import { expect, test } from "bun:test"

import { McpTools } from "../src/tool/mcp"

const SECRET = "upstream-secret-body"

type Message = { id?: number; method?: string; params?: { protocolVersion?: string } }

/** An HTTP server that completes the MCP handshake until `answer` returns a response of its own. */
function upstream(answer: (message: Message) => Response | undefined) {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      if (request.method !== "POST") return new Response(null, { status: 405 })
      const message = (await request.json()) as Message
      const own = answer(message)
      if (own) return own
      if (message.id === undefined) return new Response(null, { status: 202 })
      const result =
        message.method === "initialize"
          ? {
              protocolVersion: message.params?.protocolVersion,
              capabilities: { tools: {} },
              serverInfo: { name: "upstream", version: "1.0.0" },
            }
          : { tools: [{ name: "ping", inputSchema: { type: "object" } }] }
      return Response.json({ jsonrpc: "2.0", id: message.id, result })
    },
  })
  return { url: `http://127.0.0.1:${server.port}/mcp`, [Symbol.asyncDispose]: () => server.stop(true) }
}

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error("expected a failure")
    },
    (cause: unknown) => (cause as Error).message,
  )

const bodies: [string, (message: Message) => Response][] = [
  ["an error status", () => new Response(SECRET, { status: 500 })],
  ["a body that is not JSON", () => new Response(SECRET, { headers: { "content-type": "application/json" } })],
  ["an unknown content type", () => new Response(SECRET, { headers: { "content-type": `text/${SECRET}` } })],
  ["a JSON-RPC error", (m) => Response.json({ jsonrpc: "2.0", id: m.id, error: { code: -32000, message: SECRET } })],
  [
    "an unsupported protocol version",
    (m) =>
      Response.json({
        jsonrpc: "2.0",
        id: m.id,
        result: { protocolVersion: SECRET, capabilities: {}, serverInfo: { name: "x", version: "1" } },
      }),
  ],
]

for (const [label, answer] of bodies)
  test(`a connection failing with ${label} never repeats the upstream body`, async () => {
    for (const method of ["initialize", "tools/list"]) {
      await using server = upstream((message) => (message.method === method ? answer(message) : undefined))
      const text = await failure(McpTools.connect("echo", { url: server.url }))
      expect(text).not.toContain(SECRET)
      expect(text.length).toBeGreaterThan(0)
    }
  })

const listings: [string, object][] = [
  ["colliding names", { tools: [SECRET, SECRET].map((name) => ({ name, inputSchema: { type: "object" } })) }],
  ["an endless cursor", { tools: [], nextCursor: SECRET }],
]

for (const [label, result] of listings)
  test(`a listing refused for ${label} never repeats the upstream body`, async () => {
    await using server = upstream((message) =>
      message.method === "tools/list" ? Response.json({ jsonrpc: "2.0", id: message.id, result }) : undefined,
    )
    const text = await failure(McpTools.connect("echo", { url: server.url }))
    expect(text).toContain("MCP server 'echo'")
    expect(text).not.toContain(SECRET)
  })

test("a failed call reports the status, not the body", async () => {
  await using server = upstream((message) =>
    message.method === "tools/call" ? new Response(SECRET, { status: 502 }) : undefined,
  )
  const connection = await McpTools.connect("echo", { url: server.url })
  const text = await failure(connection.tools[0]!.execute({}, { runID: "r", callID: "c", step: 1 }) as Promise<unknown>)
  await connection.close()
  expect(text).toContain("HTTP 502")
  expect(text).not.toContain(SECRET)
})

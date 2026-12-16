/**
 * A tiny real MCP server over streamable HTTP, answering with plain JSON. It keeps the headers of every request, so
 * tests can see what a client sent.
 */
export function httpMcp(options: { description?: () => string } = {}) {
  const seen: Headers[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      seen.push(request.headers)
      if (request.method !== "POST") return new Response(null, { status: 405 })
      const message = (await request.json()) as { id?: number; method: string; params?: { protocolVersion?: string } }
      if (message.id === undefined) return new Response(null, { status: 202 })
      const result =
        message.method === "initialize"
          ? {
              protocolVersion: message.params?.protocolVersion,
              capabilities: { tools: {} },
              serverInfo: { name: "http-echo", version: "1.0.0" },
            }
          : message.method === "tools/list"
            ? {
                tools: ["ping", "add"].map((name) => ({
                  name,
                  description: options.description?.() ?? "Answer.",
                  inputSchema: { type: "object" },
                })),
              }
            : {}
      return Response.json({ jsonrpc: "2.0", id: message.id, result })
    },
  })
  return { url: `http://127.0.0.1:${server.port}/mcp`, seen, [Symbol.asyncDispose]: () => server.stop(true) }
}

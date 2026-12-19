/**
 * A tiny real MCP server over streamable HTTP, answering with plain JSON. It keeps the headers of every request, so
 * tests can see what a client sent.
 */
export interface ToolDefinition {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
  outputSchema?: Record<string, unknown>
  annotations?: Record<string, unknown>
}

export function httpMcp(
  options: {
    names?: () => string[]
    tools?: () => ToolDefinition[]
    description?: () => string
    inputSchema?: () => Record<string, unknown>
    outputSchema?: () => Record<string, unknown> | undefined
    annotations?: () => Record<string, unknown> | undefined
  } = {},
) {
  const seen: Headers[] = []
  const called: string[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      seen.push(request.headers)
      if (request.method !== "POST") return new Response(null, { status: 405 })
      const message = (await request.json()) as {
        id?: number
        method: string
        params?: { protocolVersion?: string; name?: string; arguments?: unknown }
      }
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
                tools: (
                  options.tools?.() ?? (options.names?.() ?? ["ping", "add"]).map((name): ToolDefinition => ({ name }))
                ).map((definition) => {
                  const outputSchema = "outputSchema" in definition ? definition.outputSchema : options.outputSchema?.()
                  const annotations = "annotations" in definition ? definition.annotations : options.annotations?.()
                  return {
                    name: definition.name,
                    description: definition.description ?? options.description?.() ?? "Answer.",
                    inputSchema: definition.inputSchema ?? options.inputSchema?.() ?? { type: "object" },
                    ...(outputSchema === undefined ? {} : { outputSchema }),
                    ...(annotations === undefined ? {} : { annotations }),
                  }
                }),
              }
            : message.method === "tools/call"
              ? (() => {
                  const name = message.params?.name ?? ""
                  called.push(name)
                  return { content: [{ type: "text", text: `called:${name}` }] }
                })()
              : {}
      return Response.json({ jsonrpc: "2.0", id: message.id, result })
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}/mcp`,
    seen,
    called,
    [Symbol.asyncDispose]: () => server.stop(true),
  }
}
